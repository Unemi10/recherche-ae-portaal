/* ============================================================
   Recherche Portaal — gekoppeld aan Firebase Firestore.
   Alle leden delen dezelfde database: wijzigingen van de ene
   gebruiker verschijnen automatisch bij iedereen (onSnapshot),
   zonder dat iemand hoeft te verversen.
   ============================================================ */

// Wordt bij elke nieuwe versie van dit bestand aangepast (gebeurt door wie dit bestand aanlevert,
// niet iets om zelf bij te houden). Dient om te detecteren wanneer EEN TAB NOG VEROUDERDE CODE
// DRAAIT: een tab die dagen/weken geleden geopend werd, blijft die oude code (en de oude data die
// toen in zijn geheugen zat) gebruiken totdat hij zelf ververst wordt — ook al is er ondertussen
// allang een nieuwe versie online gezet. Zo'n verouderde tab kan dan bij de eerstvolgende opslag
// alles overschrijven met zijn verouderde geheugen, zonder dat iemand het doorheeft (dit is wat
// op 8/12/2026 is gebeurd). controleerAppVersie() hieronder vergelijkt deze waarde periodiek met
// wat er echt online staat, en blokkeert opslaan zodra ze niet meer overeenkomen.
const APP_BUILD = "2026-12-10-r54";
let nieuweVersieBeschikbaar = false;

function controleerAppVersie(){
  fetch("app.js?_=" + Date.now(), { cache: "no-store" })
    .then(res => res.text())
    .then(tekst => {
      if (!tekst.includes(`APP_BUILD = "${APP_BUILD}"`) && !nieuweVersieBeschikbaar){
        nieuweVersieBeschikbaar = true;
        toonVersieBanner();
      }
    })
    .catch(() => {}); // Geen internet of CDN-hikje: gewoon opnieuw proberen bij de volgende check.
}
function toonVersieBanner(){
  if (document.getElementById("versieBanner")) return;
  const banner = document.createElement("div");
  banner.id = "versieBanner";
  banner.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:9999;background:#b8860b;color:#111;padding:10px 16px;text-align:center;font-size:14px;font-weight:600";
  banner.innerHTML = `Er is een nieuwere versie van dit portaal online gezet. Herlaad deze pagina voor je verdergaat &mdash; anders kan opslaan niet meer en loop je het risico dat wijzigingen verloren gaan. <button id="versieHerladen" style="margin-left:10px;padding:4px 12px;border:none;border-radius:4px;cursor:pointer;font-weight:700">Herladen</button>`;
  document.body.prepend(banner);
  document.getElementById("versieHerladen").addEventListener("click", () => location.reload());
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) controleerAppVersie(); });
setInterval(controleerAppVersie, 5 * 60 * 1000);

const firebaseConfig = {
  apiKey: "AIzaSyB_Q-jkV6Z41e8vH5V_SOmD95CHgxCry2o",
  authDomain: "belgiepd-recherche.firebaseapp.com",
  projectId: "belgiepd-recherche",
  storageBucket: "belgiepd-recherche.firebasestorage.app",
  messagingSenderId: "447517609100",
  appId: "1:447517609100:web:aa2673a41e4ccde1d83fa9"
};
let firestoreDocRef = null;
// Foto's staan NIET in het hoofddocument (dat zou de live-sync van alles zwaar en traag maken),
// maar elk in hun eigen klein document in een aparte collectie, enkel opgehaald wanneer een foto
// ook echt getoond moet worden. Zo blijft alles behalve de foto's zelf razendsnel synchroniseren.
let fotosCollectionRef = null;
// Toegangscodes staan BEWUST niet (meer) in het hoofddocument en ook niet samen in één
// doorzoekbare collectie: "recherche_toegangscodes_test/{code}" (document-ID = de code zelf) en
// "recherche_ledencodes_test/{memberId}" (document-ID = het lid-ID) zijn elk enkel op te vragen
// via get() op een gekende, exacte sleutel. De Firestore-rules staan voor beide bewust GEEN
// list()/query() toe — enkel iemand die de code (of het lid-ID) al kent kan het bijhorende
// document opvragen. Zo kan niemand, ook geen ingelogde sessie, ooit nog "alle codes in één
// keer" binnenhalen, zoals voorheen wel kon via het ene gedeelde hoofddocument.
let toegangscodesRef = null;
let ledencodesRef = null;
// Dossiers staan NIET meer in het hoofddocument: elk dossier is zijn eigen document in
// "recherche_dossiers_test/{dossierId}", elk met een eigen versienummer (zelfde optimistic-lock
// patroon als DB.save hieronder, maar nu per dossier i.p.v. voor het hele document). Dossiers zijn
// bij uitstek het onderdeel waar meerdere mensen (Recherche én AE) tegelijk in werken, dus dit is
// waar een conflict tussen twee gelijktijdige bewerkers het meest waarschijnlijk is EN waar het
// het minste zou mogen uitmaken voor andere, niet-gerelateerde dossiers (die nooit tegelijk
// "op slot" hoeven te staan enkel omdat iemand ergens anders iets opslaat).
let dossiersRef = null;
// "Wie is online"-belletje in de navigatie (zie startOnlinePresence/renderOnlineBel hieronder): elk ingelogd lid schrijft
// hier, zolang zijn tab open/zichtbaar is, elke minuut een klein "ik ben hier"-document met enkel
// naam + tijdstip. BEWUST een eigen, aparte collectie i.p.v. een veld in het hoofddocument: dat zou
// via DB.save() een volwaardige, versie-gecontroleerde transactie per heartbeat betekenen (en dus
// voortdurend schrijfconflicten met iedereen die tegelijk iets anders aan het opslaan is). Hier is
// elk document gewoon een onafhankelijke .set() op de eigen sleutel (lid-ID), zonder versiecontrole
// nodig. Vereist, in tegenstelling tot toegangscodesRef/ledencodesRef hierboven, WEL een
// Firestore-rule die list()/query() op deze collectie toelaat (voor eender welke ingelogde sessie) —
// de inhoud (naam + tijdstip) is niet gevoelig, dus dat kan hier gewoon.
let onlineRef = null;
try {
  if (typeof firebase === "undefined") throw new Error("Firebase-script niet geladen (CDN onbereikbaar?).");
  firebase.initializeApp(firebaseConfig);
  // TEST-/BACK-UPPORTAAL: bewust een ander document ("test_hoofddata" i.p.v. "hoofddata") en een
  // andere fotocollectie, zodat dit portaal nooit de echte, live Recherche-data aanraakt of
  // overschrijft. Pas wanneer iets hier volledig getest en goedgekeurd is, wordt het overgezet
  // naar de echte site (die wel gewoon "hoofddata"/"recherche_fotos" blijft gebruiken).
  firestoreDocRef = firebase.firestore().collection("recherche").doc("test_hoofddata");
  fotosCollectionRef = firebase.firestore().collection("recherche_fotos_test");
  toegangscodesRef = firebase.firestore().collection("recherche_toegangscodes_test");
  ledencodesRef = firebase.firestore().collection("recherche_ledencodes_test");
  dossiersRef = firebase.firestore().collection("recherche_dossiers_test");
  onlineRef = firebase.firestore().collection("recherche_online_test");
} catch (err){
  console.error("Firebase-initialisatie mislukt:", err);
  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("app").innerHTML = `<div style="padding:80px 20px;text-align:center" class="muted">Kon geen verbinding maken met de database (Firebase kon niet laden).<br>Herlaad de pagina; blijft dit aanhouden, meld dit aan de verantwoordelijke.</div>`;
  });
}

function seedData(){
  return {
    members: [
      { id: 1,  naam: "Unemi",     rol: "leiding", admin: true,  specialisaties: ["OBN", "CSI", "GO"], volgorde: 1, discordId: "", callsign: "", status: "Actief" },
      { id: 2,  naam: "EXTRA",     rol: "leiding", admin: false, specialisaties: ["OBN", "CSI", "GO"], volgorde: 2, discordId: "", callsign: "", status: "Actief" },
      { id: 3,  naam: "Dex",       rol: "leiding", admin: false, specialisaties: [], volgorde: 3, discordId: "", callsign: "", status: "Actief" },
      { id: 4,  naam: "J.Eclaire", rol: "lid",     admin: false, specialisaties: [], volgorde: 4, discordId: "", callsign: "", status: "Actief" },
      { id: 5,  naam: "Jelle",     rol: "lid",     admin: false, specialisaties: [], volgorde: 5, discordId: "", callsign: "", status: "Actief" },
      { id: 6,  naam: "Mathieu",   rol: "lid",     admin: false, specialisaties: [], volgorde: 6, discordId: "", callsign: "", status: "Actief" },
      { id: 7,  naam: "SEDA",      rol: "lid",     admin: false, specialisaties: [], volgorde: 7, discordId: "", callsign: "", status: "Actief" },
      { id: 8,  naam: "Jan",       rol: "lid",     admin: false, specialisaties: [], volgorde: 8, discordId: "", callsign: "", status: "Actief" },
      { id: 9,  naam: "Seppe",     rol: "lid",     admin: false, specialisaties: [], volgorde: 9, discordId: "", callsign: "", status: "Actief" },
      { id: 10, naam: "Adam",      rol: "lid",     admin: false, specialisaties: [], volgorde: 10, discordId: "", callsign: "", status: "Actief" }
    ],
    // Deze seed-functie wordt enkel ooit gebruikt bij een volledig lege/nieuwe Firestore-database
    // (eerste opstart); eenmaal er data in Firestore staat, wordt dit nooit meer uitgevoerd. Geen
    // vaste/echte toegangscodes hier plaatsen: die zouden anders blijvend zichtbaar staan in de
    // (eventueel publieke) broncode. Leden/admins genereren na een eventuele herstart hun codes
    // gewoon opnieuw via Beheer > Toegangscodes.
    accessCodes: [],
    dossiers: [
      {
        id: "kingfisher", naam: "Kingfisher", status: "open",
        typeDelict: "Handel verdovende middelen",
        verantwoordelijke: "Unemi", datumGeopend: "23/10/2026",
        samenvatting: "Opgestart na een melding over Victor DE SMET via het Wijkteam Zuid. Lopende samenwerking met de Cobra-eenheid: meerdere meetings, onderzoekshandelingen en resultaten van telecom- en bankbevraging.",
        betrokkenen: [
          { naam: "Victor DE SMET", detail: "Hoofdverdachte &ndash; vermoedelijk handel verdovende middelen", tag: "Verdachte", tagClass: "chip-wanted" },
          { naam: "Insp. Rudi", detail: "Wijkagent Wijkteam Zuid PZ Los Santos &ndash; initiële melding", tag: "Melder", tagClass: "chip-open" },
          { naam: "Cobra-eenheid", detail: "Uitvoering onderzoekshandelingen &amp; observaties", tag: "Andere", tagClass: "chip-muted" }
        ],
        voertuigen: [
          { kenteken: "1-KFW-204", merkModel: "BMW 3-reeks", kleur: "Zwart", betrokkeneNaam: "Victor DE SMET", notities: "Gezien aan de loods tijdens de OBN-observaties.", fotos: 0 }
        ],
        acties: [
          { id: "act1", tekst: "TAP-dossier opvolgen en aanvullen zodra er nieuwe resultaten zijn.", voltooid: false, toegewezenId: 3, aangemaaktDoor: "Unemi", aangemaaktOp: "24/10/2026" },
          { id: "act2", tekst: "Victor DE SMET laten oproepen voor verhoor.", voltooid: true, toegewezenId: 1, aangemaaktDoor: "Unemi", aangemaaktOp: "23/10/2026" }
        ],
        documenten: [
          { id: "d1", type: "Melding", datum: "23/10/2026", tijd: "09:50", titel: "Melding &ndash; anonieme tip over Victor DE SMET", auteur: "Insp. Rudi",
            secties: [{ kop: "", tekst: "Insp. Rudi (Wijkteam Zuid) meldt verdachte bedrijvigheid rond Victor DE SMET aan de recherche, met vermoeden van betrokkenheid bij handel in verdovende middelen." }]
          },
          { id: "d2", type: "Bijkomende informatie", datum: "23/10/2026", tijd: "16:30", titel: "Bijkomende informatie &ndash; kenteken en voertuig", auteur: "Jelle",
            secties: [{ kop: "", tekst: "Navraag bij DIV levert een kentekenplaat op die geregistreerd staat op naam van Victor DE SMET, gekoppeld aan een bestelwagen die meermaals werd gezien in de buurt van de loods." }]
          },
          { id: "d3", type: "Algemeen verslag", datum: "24/10/2026", tijd: "10:00", titel: "Overzicht onderzoekshandelingen &ndash; 1ste ronde", auteur: "Unemi",
            secties: [
              { kop: "Jelle &ndash; navraag contacten drugswereld", tekst: "Doet navraag bij contacten in de drugswereld. Na het tonen van een foto herkennen enkele contacten DE SMET als 'King Dela'. Een concrete verblijfplaats kon niet achterhaald worden." },
              { kop: "Mathieu &ndash; sociale media", tekst: "Checkt sociale media op voertuigen van de verdachte. Onder de naam 'King Dela' worden meerdere profielen aangetroffen die mogelijk aan DE SMET gelinkt zijn." },
              { kop: "Adam &ndash; ANPR-bevraging", tekst: "Checkt de nummerplaat tegen ANPR-hits. Eén relevante hit, met meerdere registraties rond de haven." }
            ]
          },
          { id: "d4", type: "Opdracht", afkomstigVan: "Procureur des Konings", datum: "28/10/2026", tijd: "09:00", titel: "Opdracht &ndash; bevraging bankgegevens DE SMET", auteur: "Unemi",
            secties: [{ kop: "", tekst: "Machtiging verkregen om de bankgegevens van Victor DE SMET op te vragen bij het Centraal Aanspreekpunt, met het oog op het opsporen van verdachte financiële bewegingen." }]
          },
          { id: "d5", type: "Beschikbare resultaten", datum: "02/11/2026", tijd: "09:40", titel: "Resultaten &ndash; Bank", auteur: "Infocel LRD", inhoud: "Bankbevraging via het Centraal Aanspreekpunt.",
            rows: [
              { label: "Rekeningnummer", waarde: "BE71 0961 2345 6769" },
              { label: "Bank", waarde: "BNP Paribas Fortis" },
              { label: "Saldo op aanvraagdatum", waarde: "&euro; 1.240,55" },
              { label: "Opvallende verrichting", waarde: "Cashopname &euro; 4.800 op 18/10/2026" }
            ],
            aanvullingen: [
              { datum: "12/11/2026", tijd: "10:05", tekst: "Bijkomende verrichting vastgesteld: overschrijving van &euro; 2.300 naar een onbekende rekening op 06/11/2026.", auteur: "Infocel LRD" }
            ]
          },
          { id: "d6", type: "Opdracht", afkomstigVan: "Onderzoeksrechter", datum: "05/11/2026", tijd: "09:00", titel: "Opdracht &ndash; machtiging telefoontap DE SMET", auteur: "Unemi",
            secties: [{ kop: "", tekst: "Machtiging verkregen tot het afluisteren van het gsm-nummer van Victor DE SMET, op basis van de eerder verzamelde aanwijzingen." }]
          },
          { id: "d7", type: "TAP-dossier", datum: "05/11/2026", tijd: "11:00", titel: "TAP &ndash; DE SMET Victor", auteur: "Onderzoeksrechter", inhoud: "Machtiging lopende sinds 05/11/2026. Wordt aangevuld naarmate er relevante gesprekken binnenkomen.",
            rows: [
              { label: "Onderzoeksrechter", waarde: "Onderzoeksrechter Peeters" },
              { label: "Nummer onder afluistering", waarde: "0470 12 34 56" },
              { label: "Looptijd machtiging", waarde: "05/11/2026 &ndash; 05/01/2027" }
            ],
            aanvullingen: [
              { datum: "09/11/2026", tijd: "20:12", tekst: "Gesprek met onbekend nummer over 'levering vrijdag' &ndash; vermoedelijk code voor transport.", auteur: "Onderzoeksrechter" },
              { datum: "16/11/2026", tijd: "08:03", tekst: "Oproep naar Victor DE SMET waarin een ontmoeting bij de loods wordt bevestigd.", auteur: "Onderzoeksrechter" }
            ]
          },
          { id: "d8", type: "OBN-verslag", specialisatie: "OBN", datum: "14/11/2026", tijd: "23:40", auteur: "EXTRA",
            locaties: [
              { datum: "14/11/2026", tijd: "23:40", postcode: "2000", tekst: "Verdachte bedrijvigheid vastgesteld aan de loods: twee voertuigen reden rond 23u de loods binnen, deuren werden gesloten.", foto_s: 2 },
              { datum: "15/11/2026", tijd: "01:15", postcode: "2030", tekst: "Later die nacht werd één van de voertuigen opnieuw gezien ter hoogte van de kaai, mogelijk klaargemaakt voor transport.", foto_s: 1 }
            ]
          },
          { id: "d9", type: "Opdracht", afkomstigVan: "Onderzoeksrechter", datum: "19/11/2026", tijd: "09:00", titel: "Opdracht &ndash; huiszoekingsbevel loods Antwerpsesteenweg", auteur: "Unemi",
            secties: [{ kop: "", tekst: "Machtiging verkregen voor huiszoeking en inbeslagname in de loods, naar aanleiding van de vastgestelde verdachte bedrijvigheid tijdens de observaties." }]
          },
          { id: "d10", type: "GO-verslag", specialisatie: "GO", datum: "20/11/2026", tijd: "06:00", postcode: "2000", auteur: "EXTRA",
            bevindingen: "Tussenkomst op basis van het huiszoekingsbevel. Eén persoon aangetroffen en aangehouden ter plaatse.",
            tijdstippen: [
              { label: "Betreden woning", tijd: "06:00" },
              { label: "Arrestatie", tijd: "06:04" },
              { label: "Boeien", tijd: "06:05" },
              { label: "Fouilleren", tijd: "06:07" }
            ],
            rows: [{ label: "Marco STEENS (koerier)", waarde: "Aangehouden; vermoedelijk belast met transport van de partij" }]
          },
          { id: "d11", type: "CSI-verslag", specialisatie: "CSI", datum: "20/11/2026", tijd: "08:30", postcode: "2000", auteur: "Unemi",
            bevindingen: "Forensisch onderzoek van de loods, aansluitend op de tussenkomst door GO.",
            tijdstippen: [
              { label: "Ter plaatse", tijd: "08:30" },
              { label: "Aantreffen sporen", tijd: "09:10" },
              { label: "Einde tussenkomst", tijd: "11:45" }
            ],
            rows: [
              { label: "Spoor 1", waarde: "Vingerafdrukken op de laadklep van het voertuig" },
              { label: "Spoor 2", waarde: "Sporen van verpakkingsmateriaal, vermoedelijk gebruikt voor de partij" }
            ],
            foto_s: 3
          }
        ]
      },
      { id: "nachtuil", naam: "Nachtuil", status: "gesloten", typeDelict: "Inbraakreeks industriezone", verantwoordelijke: "Dex", datumGeopend: "02/09/2026", samenvatting: "Afgesloten dossier.", betrokkenen: [], voertuigen: [], documenten: [], acties: [] },
      { id: "rodeloods", naam: "Rode Loods", status: "gesloten", typeDelict: "Heling", verantwoordelijke: "EXTRA", datumGeopend: "11/08/2026", samenvatting: "Afgesloten dossier.", betrokkenen: [], voertuigen: [], documenten: [], acties: [] }
    ],
    nextMemberId: 11,
    nextDocId: 12,
    nextActieId: 3,
    activiteitenlog: [],
    agenda: [
      { id: "ag1", type: "Operatie", titel: "Operatie Nachtwacht", datum: "05/12/2026", tijd: "20:00",
        omschrijving: "Koppelploegen SANTO staan paraat om op vraag van de TO of leiding om te schakelen naar COBRA. Zie Discord voor het volledige operatieorder.",
        organisator: "Unemi", dossierId: "kingfisher", aangemaaktDoor: "Unemi", aangemaaktOp: "27/11/2026" },
      { id: "ag2", type: "Opleiding", titel: "Opleiding basis verhoortechnieken", datum: "10/12/2026", tijd: "19:00",
        omschrijving: "Interne opleiding voor nieuwe rechercheurs in opleiding: opbouw van een verhoor, cautieplicht en verslaggeving.",
        organisator: "Dex", dossierId: null, aangemaaktDoor: "Dex", aangemaaktOp: "25/11/2026" }
    ],
    // Mededelingen: korte, informatieve berichten van leiding/hoofdrechercheur (nieuwe richtlijn,
    // aankondiging,...) zonder dat er per se een datum/aanwezigheid bij hoort — zie
    // renderMededelingen. Optioneel te koppelen aan een agendapunt (gekoppeldAgendaId) voor
    // wanneer het wél om een moment met aanwezigheidsregistratie gaat (bv. een opleiding).
    mededelingen: [],
    // Handleidingtekst per opleidingsrubriek (zie RECHERCHE_OPLEIDING_RUBRIEKEN) &mdash; één gedeelde
    // tekst voor iedereen, door Leiding bewerkt, enkel raadpleegbaar als naslagwerk ná het behalen
    // van de rubriek (zie renderRechercheOpleidingenBlok).
    opleidingHandleidingen: {},
    // Examenvragenbank per rubriek (door Leiding beheerd, zie renderExamenVragenBeheer) en de
    // bijhorende instellingen (zie examenInstellingVoorRubriek).
    examenVragen: {},
    examenInstellingen: {}
  };
}

/* ---------------- data layer ---------------- */
// Vult ontbrekende velden aan bij data die al in Firestore stond vóór een schema-update,
// zodat oudere opgeslagen gegevens niet stuklopen op nieuwere code (bv. ontbrekend admin-veld).
function migrateDb(data){
  // Toegangscodes worden zonder "-" gebruikt; oudere (ook al gemigreerde) codes met een "-" erin
  // worden hier automatisch opgeschoond, telkens opnieuw, zodat dit ook werkt voor wie de vorige
  // versie met de echte ploeg (en toen nog met "-") al geopend had.
  (data.accessCodes || []).forEach(c => { if (c.code.includes("-")) c.code = c.code.replace(/-/g, ""); });
  // Eenmalige vervanging van de placeholder-testleden (Insp. Unemi/Lemmens/De Smet) door de
  // echte ploeg, voor wie al eerder met de placeholder-data had geopend. Enkel wanneer de
  // ledenlijst nog exact de oude 3 placeholders is (dus niets zelf aangepast/toegevoegd), en
  // maar één keer dankzij de rosterV2-vlag.
  if (!data.rosterV2){
    const namen = (data.members || []).map(m => m.naam).sort().join("|");
    if (namen === ["Insp. De Smet", "Insp. Lemmens", "Insp. Unemi"].sort().join("|")){
      const fresh = seedData();
      data.members = fresh.members;
      data.accessCodes = fresh.accessCodes;
      data.nextMemberId = fresh.nextMemberId;
      // Dossiers/documenten (en hun verwijzingen naar "Insp. Unemi" e.d.) laten we met rust als
      // de admin die intussen al bewerkt heeft; enkel bij exact de seed-dossiers vervangen we ook die.
      const dossierNamen = (data.dossiers || []).map(d => d.id).sort().join("|");
      if (dossierNamen === ["kingfisher", "nachtuil", "rodeloods"].sort().join("|")){
        data.dossiers = fresh.dossiers;
        data.nextDocId = fresh.nextDocId;
      }
    }
    data.rosterV2 = true;
  }
  // Eenmalige, expliciet gevraagde reset van de documenten in het Kingfisher-demo-dossier naar de
  // nieuwe fictieve chronologie die alle 9 echte documenttypes toont. Dit overschrijft bewust ook
  // een reeds geopende/aangepaste browser, want dit was een directe vraag van de gebruiker zelf om
  // alle documenten in dit dossier te vervangen. Andere dossiers en alle eigen aanpassingen
  // daarbuiten (leden, andere dossiers, betrokkenen, ...) blijven onaangeroerd. Draait maar één
  // keer dankzij de kingfisherDemoV2-vlag.
  if (!data.kingfisherDemoV2){
    const fresh = seedData();
    const freshKingfisher = fresh.dossiers.find(d => d.id === "kingfisher");
    const kingfisher = (data.dossiers || []).find(d => d.id === "kingfisher");
    if (kingfisher && freshKingfisher){
      kingfisher.documenten = freshKingfisher.documenten;
      data.nextDocId = Math.max(data.nextDocId || 0, fresh.nextDocId);
    }
    data.kingfisherDemoV2 = true;
  }
  // Referentie naar de oorspronkelijke seed, zodat een ontbrekend admin-veld (data die al in
  // localStorage stond vóór dit veld bestond) overneemt wat die persoon oorspronkelijk was
  // (bv. Unemi = admin), in plaats van iedereen stilzwijgend non-admin te maken.
  const seedMembers = seedData().members;
  (data.members || []).forEach(m => {
    if (m.admin === undefined){
      const seedMatch = seedMembers.find(sm => sm.id === m.id) || seedMembers.find(sm => sm.naam === m.naam);
      m.admin = seedMatch ? seedMatch.admin : false;
    }
    if (m.discordId === undefined) m.discordId = "";
    if (m.status === undefined) m.status = "Actief";
    // Persoonlijk profiel (ledenlijst, enkel zichtbaar/aanklikbaar voor aangemelde gebruikers):
    // profielfoto (hergebruikt dezelfde fotosCollectionRef als documentfoto's), lid sinds (voor
    // bestaande leden handmatig in te vullen door leiding/admin via Ledenbeheer, nieuwe leden
    // krijgen dit automatisch; zie openMemberForm), laatst actief (bijgewerkt bij het aanmelden; zie
    // login), een korte bio/voorstelling en een optionele verjaardag (DD/MM, bewust zonder jaartal).
    if (m.profielFoto === undefined) m.profielFoto = null;
    if (m.lidSinds === undefined) m.lidSinds = null;
    if (m.laatstActief === undefined) m.laatstActief = null;
    if (m.bio === undefined) m.bio = "";
    if (m.verjaardag === undefined) m.verjaardag = "";
    // Nota's/waarschuwingen/sancties (Leiding-only, zie magNotasBeheren/openNotasForm hieronder):
    // losstaand van het profiel zelf, enkel bereikbaar via Ledenbeheer.
    if (!Array.isArray(m.notas)) m.notas = [];
    // AE-integratie: een lid kan tegelijk actief zijn in meerdere diensten (bv. zowel Recherche als
    // AE) of binnen de AE in beide afdelingen tegelijk &mdash; elke zo'n combinatie heeft zijn eigen
    // rol, specialisatie(s) en callsign nodig (bv. Hoofdrechercheur bij de Recherche, maar Operator
    // bij AE-Interventie). Daarom heeft een lid voortaan m.toewijzingen[], i.p.v. één vast
    // eenheid/afdeling/rol/specialisaties/callsign op het lid zelf. Bestaande leden (van vóór deze
    // opsplitsing) hadden precies dat ene vaste setje; dat wordt hier eenmalig omgezet naar hun
    // eerste (en voorlopig enige) toewijzing, en de oude vlakke velden worden opgeruimd.
    if (!Array.isArray(m.toewijzingen)){
      const eenheid = m.eenheid || "recherche";
      m.toewijzingen = [{
        eenheid,
        afdeling: eenheid === "ae" ? (m.afdeling || "tactisch") : null,
        rol: m.rol || "lid",
        specialisaties: m.specialisaties || [],
        callsign: m.callsign || ""
      }];
      delete m.eenheid; delete m.afdeling; delete m.rol; delete m.specialisaties; delete m.callsign;
    }
    // "Piloot (Dava)" heet voortaan "Piloot (DAFA)"; een lid dat deze specialisatie al had
    // aangevinkt vóór de naamswijziging, krijgt hier eenmalig de nieuwe naam op dezelfde plek.
    m.toewijzingen.forEach(t => {
      if (t.specialisaties && t.specialisaties.includes("Piloot (Dava)")){
        t.specialisaties = t.specialisaties.map(s => s === "Piloot (Dava)" ? "Piloot (DAFA)" : s);
      }
      // Kandidaatstatus voor een Recherche-specialisatie (OBN/CSI/GO): los van de effectief
      // behaalde specialisaties hierboven &mdash; door Leiding toegekend zodra iemand de
      // mondelinge opleiding/presentatie gevolgd heeft, geeft enkel toegang tot de opleidingspagina
      // (zie RECHERCHE_OPLEIDING_RUBRIEKEN/magRechercheRubriekZien), nog geen echte specialisatie.
      if (t.eenheid === "recherche" && !Array.isArray(t.kandidaatSpecialisaties)) t.kandidaatSpecialisaties = [];
      // Zelfde opzet, maar voor een door Leiding zelf aangemaakte opleiding (zie
      // data.aangemaakteOpleidingen/opleidingRubriekenVoorGroep) &mdash; kandidaatstatus per lid, los
      // van de vaste basis-/specialisatierubrieken hierboven. Sinds de AE-opleidingenuitbreiding ook
      // van toepassing op AE-toewijzingen (voorheen enkel Recherche, toen enkel LRD eigen opleidingen
      // kon aanmaken).
      if (!Array.isArray(t.kandidaatCustom)) t.kandidaatCustom = [];
      // Zelfde opzet, maar voor de basisopleiding zelf: voorheen gaf de rol "Rechercheur in
      // opleiding" automatisch toegang tot de basisopleidingspagina, zonder dat Leiding dit apart
      // moest aanvinken (in tegenstelling tot OBN/CSI/GO, die altijd al een kandidatenbeheer hadden).
      // Een lid dat al in opleiding was vóór deze wijziging, wordt hier eenmalig gegradueerd
      // (kandidaatBasis = true) zodat niemand plots de toegang verliest; een nieuw toegewezen
      // "opleiding"-rol vereist voortaan wel de expliciete aanvinking door Leiding, net als bij een
      // specialisatie.
      if (t.eenheid === "recherche" && t.kandidaatBasis === undefined){
        t.kandidaatBasis = t.rol === "opleiding";
      }
    });
    // Opleidingshistoriek/-status per rubriek (examens, praktijkevaluatie, toekenning) &mdash; zie
    // RECHERCHE_OPLEIDING_RUBRIEKEN. Leeg object; de eigenlijke rubriek-subvelden worden lazy
    // aangemaakt (zie opleidingRecord) zodra een leidinggevende voor dit lid iets registreert.
    if (!m.opleidingen) m.opleidingen = {};
    // Migratie: de praktijkevaluatie-status "gestart" viel in de praktijk niet te onderscheiden van
    // "lopende" &mdash; beide statussen worden hier samengevoegd tot "lopende" (zie PRAKTIJK_STATUS_LABEL).
    Object.values(m.opleidingen).forEach(rec => {
      if (rec && rec.praktijk && rec.praktijk.status === "gestart") rec.praktijk.status = "lopende";
    });
  });
  if (!data.opleidingHandleidingen) data.opleidingHandleidingen = {};
  // Migratie: een handleiding was vroeger één platte tekst (string); wordt nu, net als een
  // Algemeen verslag, opgebouwd uit herhaalbare secties (kop + opgemaakte tekst + foto's). Een
  // bestaande string wordt hier eenmalig de eerste (ongetitelde) sectie van het nieuwe formaat.
  Object.keys(data.opleidingHandleidingen).forEach(key => {
    const h = data.opleidingHandleidingen[key];
    if (typeof h === "string"){
      data.opleidingHandleidingen[key] = h ? { secties: [{ kop: "", tekst: h, fotos: [] }] } : { secties: [] };
    } else if (h && !Array.isArray(h.secties)){
      h.secties = [];
    }
  });
  if (!data.examenVragen) data.examenVragen = {};
  if (!data.examenInstellingen) data.examenInstellingen = {};
  // Door LRD-Leiding zelf aangemaakte opleidingen (naast de 4 vaste rubrieken hierboven) — zie
  // alleLrdRubrieken/openNieuweOpleidingForm. Elke rubriek: { key, titel, type: "custom",
  // secties: { examen, handleiding, resultaten, praktijk }, toekenning: null | { type: "rol"|
  // "specialisatie", waarde } }.
  if (!Array.isArray(data.aangemaakteOpleidingen)) data.aangemaakteOpleidingen = [];
  // Elke zelf aangemaakte opleiding hoort sinds de AE-opleidingenuitbreiding bij een "groep":
  // "recherche" (LRD), "tactisch" of "interventie" (AE) — zie opleidingRubriekenVoorGroep. Bestaande
  // opleidingen van vóór deze uitbreiding hadden nog geen groep-veld en waren altijd Recherche-only.
  data.aangemaakteOpleidingen.forEach(r => { if (!r.groep) r.groep = "recherche"; });
  // Sleutels van (vaste) opleidingsrubrieken die Leiding verwijderd heeft — zie
  // verwijderOpleidingRubriek/opleidingRubriekenVoorGroep. Enkel van toepassing op de
  // specialisatie-rubrieken (OBN/CSI/GO); de basisopleiding kan niet verwijderd worden (gekoppeld aan
  // de rol-opbouw), maar wel hernoemd (zie vasteRubriekTitels hieronder). Vervangt het vroegere,
  // omkeerbare "archiveren" (gearchiveerdeRubrieken) — een eerder gearchiveerde rubriek wordt hier
  // eenmalig als verwijderd overgenomen, aangezien er geen "actief/gearchiveerd"-onderscheid meer is.
  if (!Array.isArray(data.verwijderdeVasteRubrieken)){
    data.verwijderdeVasteRubrieken = Array.isArray(data.gearchiveerdeRubrieken) ? data.gearchiveerdeRubrieken.slice() : [];
  }
  // Op uitdrukkelijke vraag van Leiding: OBN/CSI/GO gaven een lege pagina bij het openen (crasht door
  // oneindige recursie, zie rubriekIsGearchiveerd-opruiming hieronder), dus kon de "Opleiding
  // verwijderen"-knop daar niet voor gebruikt worden. Bewust BUITEN de if hierboven (dus bij elke
  // (her)lading opnieuw gecontroleerd, niet enkel de allereerste keer) — anders blijft dit zonder
  // effect zodra verwijderdeVasteRubrieken al bestond vóór deze regel werd toegevoegd. Idempotent:
  // eenmaal verwijderd, voegt dit niets meer toe. Leiding maakt ze zelf, indien gewenst, opnieuw aan
  // als zelf aangemaakte opleiding.
  ["obn", "csi", "go"].forEach(k => { if (!data.verwijderdeVasteRubrieken.includes(k)) data.verwijderdeVasteRubrieken.push(k); });
  // Titel-overrides voor vaste rubrieken (enkel "basis" heeft een "Titel bewerken"-knop, zie
  // hernoemOpleiding) — RECHERCHE_OPLEIDING_RUBRIEKEN zelf blijft ongewijzigd in de broncode.
  if (!data.vasteRubriekTitels || typeof data.vasteRubriekTitels !== "object") data.vasteRubriekTitels = {};
  // Recherche-specialisaties: { key, naam }[], volledig data-gedreven en beheerd via
  // openSpecialisatiesBeheerForm (Leiding/admin-only). Bij de allereerste keer dat dit veld nog niet
  // bestaat, zaaien we het met de 3 specialisaties die vroeger hardcoded waren (OBN/CSI/GO, key=naam
  // zodat bestaande ledengegevens — die deze strings al rechtstreeks bevatten — zonder wijziging
  // blijven werken), aangevuld met eventuele specialisaties die al aangemaakt waren via de
  // tussenversie met data.aangemaakteSpecialisaties (gewone string-lijst, hier ingepast als eigen
  // key+naam-paren en dat oude veld nadien opgeruimd).
  if (!Array.isArray(data.specialisaties)){
    const vasteKeys = ["OBN", "CSI", "GO"];
    const overgenomenCustom = (Array.isArray(data.aangemaakteSpecialisaties) ? data.aangemaakteSpecialisaties : [])
      .filter(s => !vasteKeys.includes(s));
    data.specialisaties = vasteKeys.map(k => ({ key: k, naam: k }))
      .concat(overgenomenCustom.map(s => ({ key: s, naam: s })));
    delete data.aangemaakteSpecialisaties;
  }
  // AE-specialisaties: zelfde data-gedreven { key, naam }[]-model, maar per afdeling (tactisch/
  // interventie) — zie openSpecialisatiesBeheerForm (AE-leiding/admin-only). Gezaaid met de vroeger
  // hardcoded AE_SPECIALISATIES-lijsten (key=naam, dus bestaande ledengegevens blijven werken).
  if (!data.aeSpecialisaties || typeof data.aeSpecialisaties !== "object"){
    const vasteAe = {
      tactisch: ["Basis", "Medic", "EOD", "Sniper", "Piloot (DAFA)", "K9", "Breacher"],
      interventie: ["Basis", "Medic", "ERT", "First Speaker"]
    };
    data.aeSpecialisaties = {
      tactisch: vasteAe.tactisch.map(s => ({ key: s, naam: s })),
      interventie: vasteAe.interventie.map(s => ({ key: s, naam: s }))
    };
  }
  // Zelfde opsplitsing voor dossiers: een dossier hoort bij precies één eenheid, en is enkel
  // zichtbaar/bewerkbaar voor leden van diezelfde eenheid (zie renderDossierLijst/renderApp).
  // Bestaande dossiers (allemaal van vóór de AE-integratie) zijn Recherche-dossiers.
  (data.dossiers || []).forEach(d => {
    if (!d.eenheid) d.eenheid = "recherche";
  });
  // Ontbrekende volgorde (oudere data): geef elk lid zonder volgorde-veld een oplopend nummer,
  // in de volgorde waarin ze nu in de lijst staan.
  if ((data.members || []).some(m => m.volgorde === undefined)){
    let next = Math.max(0, ...data.members.filter(m => typeof m.volgorde === "number").map(m => m.volgorde)) + 1;
    data.members.forEach(m => { if (m.volgorde === undefined) m.volgorde = next++; });
  }
  // Eenmalige aanmaak van een verborgen adminaccount: logt in met een gewone, automatisch
  // gegenereerde toegangscode zoals elk ander lid, maar komt nergens voor in een ledenlijst,
  // -beheer, teller of keuzelijst (zie zichtbareLeden() en alle plekken die dat gebruiken).
  // Draait maar één keer dankzij de verborgenAdminV1-vlag; zelfde patroon als de andere
  // eenmalige migraties hierboven (de vlag en de nieuwe data worden pas écht weggeschreven bij
  // de eerstvolgende gewone opslag, net als bij rosterV2/kingfisherDemoV2 hierboven).
  if (!data.verborgenAdminV1){
    if (!data.members.some(m => m.verborgen)){
      const verborgenId = (data.nextMemberId || 1) + 9000;
      data.members.push({ id: verborgenId, naam: "Beheer", admin: true, volgorde: 9999, discordId: "", status: "Actief", verborgen: true, heeftCode: false, toewijzingen: [{ eenheid: "recherche", afdeling: null, rol: "leiding", specialisaties: [], callsign: "" }] });
      // Geen code meer hier genereren (dat kon enkel synchroon via het oude, ondertussen dode
      // data.accessCodes-mechanisme — login() leest dat sinds de toegangscodes-herstructurering
      // niet meer). In plaats daarvan enkel een vlag zetten; startDbSync() hieronder genereert de
      // echte code async via toegangscodesRef/ledencodesRef, net als bij elk ander nieuw lid.
      data.verborgenAdminCodeNodigVoor = verborgenId;
    }
    data.verborgenAdminV1 = true;
  }
  if (data.nextActieId === undefined) data.nextActieId = 1;
  if (!data.activiteitenlog) data.activiteitenlog = [];
  if (!data.agenda) data.agenda = [];
  if (!data.mededelingen) data.mededelingen = [];
  // "Ontmoeting" is hernoemd naar "Meeting" (professionelere, kortere benaming); bestaande
  // agendapunten met het oude type volgen automatisch mee. Elk agendapunt krijgt daarnaast een
  // leeg aanwezigheid-object als dat nog ontbreekt (oudere data van vóór de RSVP-checklist).
  data.agenda.forEach(a => {
    if (a.type === "Ontmoeting") a.type = "Meeting";
    if (!a.aanwezigheid) a.aanwezigheid = {};
    // Oudere agendapunten (van vóór de voorstel/goedkeuring-flow) zijn altijd rechtstreeks
    // aangemaakt door leiding, dus die gelden meteen als goedgekeurd.
    if (!a.status) a.status = "goedgekeurd";
    // AE-integratie: een agendapunt is zichtbaar voor "recherche" (LRD), "ae", of "beide"
    // (gezamenlijk, bv. een versterkte huiszoeking). Oudere agendapunten (van vóór deze
    // opsplitsing) waren voor iedereen zichtbaar, dus die blijven "beide".
    if (!a.scope) a.scope = "beide";
  });
  (data.dossiers || []).forEach(d => {
    if (d.opsporing === undefined) d.opsporing = false;
    if (!d.betrokkenen) d.betrokkenen = [];
    if (!d.voertuigen) d.voertuigen = [];
    // Het vroegere, nooit in de interface gebruikte "bewijs"-veld opruimen: bewijsstukken worden
    // gewoon binnen het CSI-verslag zelf vernoemd, dus dit losse veld is overbodig.
    if (d.bewijs !== undefined) delete d.bewijs;
    if (!d.documenten) d.documenten = [];
    if (!d.acties) d.acties = [];
    // Zelfde reden als bij betrokkenen hierboven: vast, uniek ID voor elk voertuig.
    d.voertuigen.forEach(v => { if (!v.id) v.id = genereerVoertuigId(); });
    d.betrokkenen.forEach(b => {
      // Vast, uniek ID zodat een betrokkene nog teruggevonden kan worden bij het bewerken/
      // verwijderen, ook als de databoom intussen door een nieuwe Firestore-synchronisatie
      // vervangen is (zelfde reden als bij aanvullingen, zie vindLeefBetrokkene).
      if (!b.id) b.id = genereerBetrokkeneId();
      if (b.signalement === undefined) b.signalement = "";
      // De oude "Foto beschikbaar (plaatshouder)"-checkbox wordt een echte foto-teller, zoals
      // elders in de app (OBN/CSI/Bijstandsaanvraag): true wordt 1 foto, anders 0.
      if (b.fotos === undefined) b.fotos = b.foto ? 1 : 0;
      delete b.foto;
      // Hernoemde/vervallen tags bij betrokkenen eenmalig rechtzetten: "Gezocht" en "Verdachte"
      // vallen samen onder "Verdachte" (rood), "Getuige" wordt "Bron/Getuige", "Meldende dienst"
      // wordt "Melder", en de rest (bv. "Ondersteunende dienst") valt onder de algemene "Andere".
      if (b.tag === "Gezocht" || b.tag === "Verdachte"){ b.tag = "Verdachte"; b.tagClass = "chip-wanted"; }
      else if (b.tag === "Getuige" || b.tag === "Bron/Getuige"){ b.tag = "Bron/Getuige"; b.tagClass = "chip-open"; }
      else if (b.tag === "Meldende dienst" || b.tag === "Melder"){ b.tag = "Melder"; b.tagClass = "chip-open"; }
      else if (b.tag !== "Slachtoffer" && b.tag !== "Andere"){ b.tag = "Andere"; b.tagClass = "chip-muted"; }
    });
    d.documenten.forEach(doc => {
      if (!doc.aanwezigen) doc.aanwezigen = [];
      if (doc.secties) doc.secties.forEach(s => {
        if (s.postcode === undefined) s.postcode = "";
        if (s.fotos === undefined) s.fotos = 0;
      });
      // CSI/GO-verslagen toonden nog geen tijdstip in de chronologie (enkel de postcode); dit zet
      // het eenmalig recht naar het eerste ingevulde tijdstip, zoals een OBN-verslag dat ook al deed.
      if ((doc.type === "CSI-verslag" || doc.type === "GO-verslag") && !doc.tijd && doc.tijdstippen && doc.tijdstippen.length){
        doc.tijd = doc.tijdstippen[0].tijd || "";
      }
      // Oudere "Lopende TAP"-documenten waren nog gewoon getypeerd als "Beschikbare resultaten"
      // (enkel via de titel herkenbaar); nu dat een eigen documenttype is (met rode highlight),
      // zetten we dat hier eenmalig recht.
      if (doc.type === "Beschikbare resultaten" && doc.titel && doc.titel.indexOf("Lopende TAP") === 0){
        doc.type = "Lopende TAP";
      }
      // "Lopende TAP" heet voortaan "TAP-dossier"; bestaande documenten krijgen hier eenmalig het nieuwe type.
      if (doc.type === "Lopende TAP") doc.type = "TAP-dossier";
      if (doc.type === "Beschikbare resultaten" || doc.type === "TAP-dossier" || doc.type === "Bijstandsaanvraag"){
        if (!doc.rows) doc.rows = [];
        if (!doc.aanvullingen) doc.aanvullingen = [];
      }
      // Elke aanvulling krijgt een vast, uniek ID (oudere aanvullingen, van vóór dit bestond,
      // krijgen er hier eenmalig één). Nodig zodat een aanvulling nog teruggevonden kan worden
      // bij het bewerken/verwijderen, ook als de databoom intussen door een nieuwe Firestore-
      // synchronisatie vervangen is (zie vindLeefDoc).
      if (doc.aanvullingen) doc.aanvullingen.forEach(a => { if (!a.id) a.id = genereerAanvullingId(); });
      // Een Bijstandsaanvraag had de "Reden/context" eerst nog in het gedeelde "inhoud"-veld staan;
      // dat verhuist hier eenmalig naar het eigen "reden"-veld van de nieuwe, uitgebreidere opbouw.
      if (doc.type === "Bijstandsaanvraag" && !doc.reden && doc.inhoud){
        doc.reden = doc.inhoud;
        doc.inhoud = "";
      }
      // "Beschrijving locatie/woning" en "Omschrijving opdracht / gewenste ondersteuning" waren
      // eerst nog gewone rijen in de gegeventabel; die verhuizen hier eenmalig naar hun eigen vak
      // (beschrijving locatie/woning komt samen met "Beschrijving van het pand" te staan).
      if (doc.type === "Bijstandsaanvraag" && doc.rows && doc.rows.length){
        const vindEnHaalWeg = (label) => {
          const i = doc.rows.findIndex(r => r.label === label);
          if (i === -1) return "";
          return doc.rows.splice(i, 1)[0].waarde || "";
        };
        const locatie = vindEnHaalWeg("Beschrijving locatie/woning");
        const opdracht = vindEnHaalWeg("Omschrijving opdracht / gewenste ondersteuning");
        if (locatie && !doc.pand) doc.pand = locatie;
        else if (locatie) doc.pand = doc.pand + "\n" + locatie;
        if (opdracht && !doc.omschrijvingOpdracht) doc.omschrijvingOpdracht = opdracht;
      }
      // De rij "Postcode" bij een Bijstandsaanvraag krijgt een duidelijkere naam, zodat niet
      // verward wordt met bv. een postcode die ergens anders (briefing, pand) vermeld staat.
      if (doc.type === "Bijstandsaanvraag" && doc.rows && doc.rows.length){
        doc.rows.forEach(r => { if (r.label === "Postcode") r.label = "Postcode tussenkomst"; });
      }
      // "Omschrijving opdracht / gewenste ondersteuning" had nog een eigen vak; dit hoort inhoudelijk
      // bij "Reden / context" en wordt hier eenmalig samengevoegd tot één vak.
      if (doc.type === "Bijstandsaanvraag" && doc.omschrijvingOpdracht){
        doc.reden = doc.reden ? doc.reden + "\n\n" + doc.omschrijvingOpdracht : doc.omschrijvingOpdracht;
        doc.omschrijvingOpdracht = "";
      }
    });
  });
  // Oudere "Algemeen verslag"/"Melding"/"Bijkomende informatie"/"Opdracht"-documenten hadden één
  // los tekstveld "inhoud"; dat wordt nu één sectie in de nieuwe, herhaalbare sectie-opbouw
  // (dezelfde aanpak als de locatieblokken bij OBN/CSI/GO-verslagen), zodat bestaande documenten
  // gewoon blijven werken en verder aangevuld kunnen worden met extra secties.
  (data.dossiers || []).forEach(d => {
    (d.documenten || []).forEach(doc => {
      // "Beschikbare resultaten" en specialisatie-verslagen (locaties) blijven ongemoeid; enkel de
      // eenvoudige documenttypes (Melding, Algemeen verslag, Bijkomende informatie, Opdracht) kregen
      // vroeger enkel "inhoud" en krijgen nu hun eerste sectie daaruit. TAP-dossier en Bijstandsaanvraag
      // gebruiken net als "Beschikbare resultaten" de rijen-opbouw (doc.rows), geen secties &mdash;
      // die moeten hier dus ook uitgesloten worden, anders krijgen ze bij een leeg "inhoud"-veld
      // (bv. een Bijstandsaanvraag, die "inhoud" nooit gebruikt) per ongeluk een lege sectie, die
      // elders (bv. de postcode-herkenning op de kaart) dan stilzwijgend voorrang krijgt op de rijen.
      if (doc.type !== "Beschikbare resultaten" && doc.type !== "TAP-dossier" && doc.type !== "Bijstandsaanvraag" && !doc.locaties && !doc.secties && doc.inhoud !== undefined){
        doc.secties = [{ kop: "", tekst: doc.inhoud || "" }];
      }
      // Opruimen van bestaande data die door bovenstaande (voor deze twee types te ruime) conditie
      // al eerder per ongeluk een lege sectie meekreeg.
      if ((doc.type === "TAP-dossier" || doc.type === "Bijstandsaanvraag") && doc.secties){
        delete doc.secties;
      }
    });
  });
  // Veiligheidsnet: als er door oudere/overgangsdata niemand meer admin is, zou niemand nog iets
  // kunnen bewerken of verwijderen en zit iedereen vast. Maak in dat geval het eerste leiding-lid
  // opnieuw admin, zodat er altijd minstens één account is dat dit kan herstellen.
  const members = data.members || [];
  const heeftLeidingToewijzing = m => (m.toewijzingen || []).some(t => t.rol === "leiding");
  if (members.length && !members.some(m => heeftLeidingToewijzing(m) && m.admin === true)){
    const eersteLeiding = members.find(heeftLeidingToewijzing);
    if (eersteLeiding) eersteLeiding.admin = true;
  }
  // Gelezen/ongelezen-status per document: "gezienDoor" houdt bij welke leden dit document (in zijn
  // huidige vorm) al geopend hebben. Bestaande documenten krijgen hier eenmalig alle huidige leden
  // toegewezen, zodat de hele bestaande chronologie niet plots als "nieuw" oplicht voor iedereen;
  // vanaf nu telt enkel een echt nieuw document of een nieuwe aanvulling nog als ongelezen.
  if (!data.gelezenStatusV1){
    const alleLedenIds = members.map(m => m.id);
    (data.dossiers || []).forEach(d => {
      (d.documenten || []).forEach(doc => { doc.gezienDoor = alleLedenIds.slice(); });
    });
    data.gelezenStatusV1 = true;
  }
  // Foto's waren tot nu toe enkel een aantal (een teller, zonder echte beeldgegevens erachter);
  // vanaf nu is elk foto-veld een reeks foto-ID's die verwijzen naar een los document in de
  // "recherche_fotos"-collectie. Een ouder getal kan niet omgezet worden naar een echte foto (er
  // stond nooit beeldmateriaal achter), dus wordt hier eenmalig een lege reeks van gemaakt.
  const naarFotoArray = (v) => Array.isArray(v) ? v : [];
  (data.dossiers || []).forEach(d => {
    (d.betrokkenen || []).forEach(b => { b.fotos = naarFotoArray(b.fotos); });
    (d.voertuigen || []).forEach(v => { v.fotos = naarFotoArray(v.fotos); });
    (d.documenten || []).forEach(doc => {
      (doc.secties || []).forEach(s => { s.fotos = naarFotoArray(s.fotos); });
      (doc.locaties || []).forEach(l => { l.foto_s = naarFotoArray(l.foto_s); });
      if (doc.foto_s !== undefined) doc.foto_s = naarFotoArray(doc.foto_s);
      if (doc.verdachtenFotos !== undefined) doc.verdachtenFotos = naarFotoArray(doc.verdachtenFotos);
      if (doc.pandFotos !== undefined) doc.pandFotos = naarFotoArray(doc.pandFotos);
      (doc.aanvullingen || []).forEach(a => { if (a.foto_s !== undefined) a.foto_s = naarFotoArray(a.foto_s); });
    });
  });
  return data;
}
let db = null;
let dbReady = false;
let dbFout = false;
// Versienummer van het hoofddocument (alles BEHALVE dossiers, zie dossiersRef hierboven) zoals het
// stond bij de laatste keer dat we het hier binnenkregen. DB.save() gebruikt dit om via een
// transactie te detecteren of iemand anders ondertussen al heeft opgeslagen sinds wij voor het
// laatst de data zagen — zie DB.save hieronder voor waarom dit nodig is (race condition).
let dbVersieBijLaatsteSync = 0;
// Per dossier-ID: het versienummer zoals we dat laatst van de server zagen, en de laatst-gekende
// inhoud (om te detecteren welk dossier precies gewijzigd is bij de volgende DB.save() — zie
// hieronder). Wordt bijgehouden door de dossiers-collectie-listener in startDbSync().
let dossiersVersies = {};
let dossiersBijLaatsteSync = {};

// Slaat één gewijzigd dossier apart op (eigen document, eigen versienummer) via dezelfde
// optimistic-lock-transactie als DB.save hieronder, maar dan per dossier i.p.v. voor het hele
// document: een conflict op dossier X blokkeert nooit het opslaan van iets in dossier Y.
function saveDossierDoc(id, schoonDossier){
  const verwachteVersie = dossiersVersies[id] || 0;
  let nieuweVersie = verwachteVersie;
  return firebase.firestore().runTransaction(transactie => {
    return transactie.get(dossiersRef.doc(id)).then(snap => {
      const liveVersie = (snap.exists && snap.data()._v) || 0;
      if (liveVersie !== verwachteVersie){
        const fout = new Error("DOSSIER_CONFLICT");
        fout.isConflict = true;
        throw fout;
      }
      nieuweVersie = liveVersie + 1;
      const metVersie = { ...schoonDossier, _v: nieuweVersie };
      transactie.set(dossiersRef.doc(id), metVersie);
    });
  }).then(() => {
    dossiersVersies[id] = nieuweVersie;
    dossiersBijLaatsteSync[id] = schoonDossier;
  }).catch(err => {
    if (err && err.isConflict){
      const naam = (schoonDossier && schoonDossier.naam) || id;
      alert(`Dossier "${naam}" werd ondertussen door iemand anders gewijzigd. Jouw wijziging op dit ene dossier kon niet worden opgeslagen — de nieuwste versie wordt automatisch opgehaald, voer je wijziging hierna opnieuw door. (Andere dossiers zijn hier niet door geraakt.)`);
    } else {
      console.error("Opslaan dossier mislukt:", err);
      alert("Dit dossier kon niet worden opgeslagen. Controleer je internetverbinding en probeer opnieuw.");
    }
  });
}

const DB = {
  // Slaat de database op, maar NIET blind: via een Firestore-transactie wordt eerst gecontroleerd
  // of het versienummer op de server nog hetzelfde is als toen wij de data voor het laatst zagen.
  // Is dat zo, dan slaan we op (en verhogen het versienummer). Is dat NIET zo — iemand anders heeft
  // ondertussen al opgeslagen — dan overschrijven we NIET blind diens wijziging, maar laten we het
  // opslaan mislukken met een duidelijke melding; de live-sync (onSnapshot) haalt vanzelf de
  // nieuwste data binnen, waarna de gebruiker zijn wijziging opnieuw kan doorvoeren.
  // Dit is geen automatische samenvoeging van twee gelijktijdige wijzigingen, maar het voorkomt wél
  // dat iemands wijziging stilzwijgend verloren gaat zonder dat iemand het ooit merkt.
  //
  // Dossiers zitten NIET meer in dit document (zie dossiersRef hierboven): elk dossier dat sinds de
  // laatste sync veranderd is, wordt hier gedetecteerd (eenvoudige inhoud-vergelijking met de
  // laatst-gekende staat) en apart, met zijn eigen versie-check, weggeschreven via saveDossierDoc —
  // dit gebeurt hier automatisch, ongeacht welke functie db.dossiers heeft gewijzigd en daarna
  // gewoon (zoals overal in deze code) DB.save(db) aanriep.
  save(database){
    if (!firestoreDocRef){
      alert("Geen databaseverbinding. Herlaad de pagina en probeer opnieuw.");
      return;
    }
    // Deze tab draait aantoonbaar verouderde code (zie APP_BUILD/controleerAppVersie hierboven):
    // NIET opslaan, want dat zou kunnen overschrijven met wat nog in het verouderde geheugen van
    // deze tab zit. Eerst herladen is verplicht.
    if (nieuweVersieBeschikbaar){
      toonVersieBanner();
      alert("Deze pagina draait een verouderde versie van het portaal. Herlaad de pagina eerst (zie balk bovenaan) voor je opnieuw opslaat.");
      return;
    }

    // 1) Dossiers: elk dossier waarvan de inhoud afwijkt van wat we laatst van de server zagen,
    // apart opslaan. De overgrote meerderheid van saves raakt precies nul of één dossier.
    const huidigeDossiers = database.dossiers || [];
    const huidigeIds = new Set();
    huidigeDossiers.forEach(d => {
      huidigeIds.add(d.id);
      const schoonD = JSON.parse(JSON.stringify(d));
      const vorige = dossiersBijLaatsteSync[d.id];
      if (vorige && JSON.stringify(vorige) === JSON.stringify(schoonD)) return; // ongewijzigd
      // Vóór het opslaan al nagaan welke foto's (bijlage of inline Quill-afbeelding) uit dit
      // dossier verdwenen zijn t.o.v. de laatst-gekende staat, zodat die ook effectief uit
      // recherche_fotos gehaald worden i.p.v. weeskopie te blijven &mdash; dit vangt elke
      // verwijdering op, ongeacht via welk formulier/veld ze gebeurde.
      verwijderWeesFotoIds(vorige, schoonD);
      saveDossierDoc(d.id, schoonD);
    });
    Object.keys(dossiersBijLaatsteSync).forEach(id => {
      if (huidigeIds.has(id)) return;
      // Dossier is lokaal verwijderd (zie bv. "Dossier volledig verwijderen") -> ook in Firestore
      // opruimen. (De foto's van dit dossier zelf worden al bij dat verwijderen opgeruimd, zie
      // fotoIdsVanDossier(liveObj).forEach(verwijderFoto) verderop in de code.)
      dossiersRef.doc(id).delete().then(() => { delete dossiersBijLaatsteSync[id]; delete dossiersVersies[id]; })
        .catch(err => console.error("Verwijderen dossier mislukt:", err));
    });

    // 2) De rest van het document (alles BEHALVE dossiers) zoals voorheen, via transactie+versienummer.
    const { dossiers, ...restDatabase } = database;
    const verwachteVersie = dbVersieBijLaatsteSync;
    // JSON round-trip: identiek gedrag als vroeger localStorage (geen undefined-velden,
    // geen functies), en Firestore aanvaardt geen "undefined" als veldwaarde.
    const schoon = JSON.parse(JSON.stringify(restDatabase));
    let nieuweVersie = verwachteVersie;
    firebase.firestore().runTransaction(transactie => {
      return transactie.get(firestoreDocRef).then(snap => {
        const liveVersie = (snap.exists && snap.data()._v) || 0;
        if (liveVersie !== verwachteVersie){
          const fout = new Error("DB_CONFLICT");
          fout.isConflict = true;
          throw fout;
        }
        nieuweVersie = liveVersie + 1;
        schoon._v = nieuweVersie;
        transactie.set(firestoreDocRef, schoon);
      });
    }).then(() => {
      // Meteen lokaal bijwerken (niet wachten op de eigen onSnapshot-echo hiervan): zo gebruikt
      // een volgende, snel opeenvolgende save() meteen de juiste, actuele verwachte versie.
      dbVersieBijLaatsteSync = nieuweVersie;
    }).catch(err => {
      if (err && err.isConflict){
        alert("Deze gegevens werden ondertussen door iemand anders gewijzigd. Je laatste wijziging kon daardoor niet worden opgeslagen — de nieuwste versie wordt automatisch opgehaald, voer je wijziging hierna opnieuw door.");
      } else {
        console.error("Opslaan naar Firestore mislukt:", err);
        alert("Je wijziging kon niet worden opgeslagen. Controleer je internetverbinding en probeer opnieuw.");
      }
    });
  }
};

// Meldt elke bezoeker (ook wie nog niet is aangemeld met een toegangscode) onzichtbaar aan bij
// Firebase zelf, via anonieme authenticatie — dit heeft niets te maken met het inloggen op het
// portaal (toegangscode), maar is nodig zodat de Firestore-regels "request.auth != null" kunnen
// vereisen i.p.v. de database voor iedereen op het internet open te zetten (zie Firestore-regels).
function startDbSyncMetAuth(){
  if (!firestoreDocRef){ startDbSync(); return; } // Firebase kon sowieso niet initialiseren; foutmelding staat al op het scherm.
  if (typeof firebase.auth !== "function"){
    console.error("Firebase Auth-script niet geladen.");
    dbFout = true;
    render();
    return;
  }
  firebase.auth().signInAnonymously().then(() => {
    startDbSync();
  }).catch((err) => {
    console.error("Anonieme aanmelding bij Firebase mislukt:", err);
    dbFout = true;
    render();
  });
}

function startDbSync(){
  if (!firestoreDocRef) return; // Firebase kon niet initialiseren; foutmelding staat al op het scherm.
  // Twee onafhankelijke live-bronnen (hoofddocument + dossiers-collectie) worden hier samengevoegd
  // tot één db-object, precies zoals de rest van de code dat altijd al verwachtte (db.dossiers is
  // gewoon een array, ongeacht waar ze vandaan komt). verwerk() doet pas iets zodra BEIDE minstens
  // één keer zijn binnengekomen, zodat we nooit een db renderen met een foutief lege dossierlijst.
  let laatsteHoofdData = null;
  let laatsteDossiersData = null;
  let hoofdKlaar = false, dossiersKlaar = false;

  const verwerk = () => {
    if (!hoofdKlaar || !dossiersKlaar) return;
    const data = laatsteHoofdData;
    data.dossiers = laatsteDossiersData;
    // Versienummer bijhouden vóór migrateDb (die zou in theorie velden kunnen aanvullen, maar
    // raakt "_v" niet aan) — dit is de versie waartegen de volgende DB.save() straks vergelijkt.
    dbVersieBijLaatsteSync = data._v || 0;
    db = migrateDb(data);
    // Net aangemaakt verborgen adminaccount (zie migrateDb/verborgenAdminV1) heeft nog geen echte
    // toegangscode: die wordt hier async aangemaakt via toegangscodesRef/ledencodesRef (zelfde
    // mechanisme als voor elk ander lid), en pas dan één keer getoond in een alert.
    if (db.verborgenAdminCodeNodigVoor){
      const verborgenId = db.verborgenAdminCodeNodigVoor;
      delete db.verborgenAdminCodeNodigVoor;
      DB.save(db);
      genereerUniekeToegangscodeAsync().then(code => {
        const batch = firebase.firestore().batch();
        batch.set(toegangscodesRef.doc(code), { memberId: verborgenId });
        batch.set(ledencodesRef.doc(String(verborgenId)), { code });
        return batch.commit().then(() => code);
      }).then(code => {
        const m = db.members.find(x => x.id === verborgenId);
        if (m) m.heeftCode = true;
        DB.save(db);
        setTimeout(() => alert("Verborgen adminaccount aangemaakt.\n\nToegangscode: " + code + "\n\nNoteer deze goed: hij wordt nergens anders getoond en kan niet opnieuw opgevraagd worden via Beheer."), 300);
      }).catch(err => console.error("Aanmaken toegangscode voor verborgen adminaccount mislukt:", err));
    }
    dbReady = true;
    render();
  };

  firestoreDocRef.onSnapshot((snap) => {
    dbFout = false;
    if (!snap.exists){
      // Eerste keer ooit: nog geen data in Firestore. Basisgegevens aanmaken, met de dossiers apart
      // in hun eigen collectie (zie dossiersRef hierboven) in plaats van in het hoofddocument.
      const fresh = seedData();
      const freshDossiers = fresh.dossiers || [];
      delete fresh.dossiers;
      firestoreDocRef.set(fresh);
      const batch = firebase.firestore().batch();
      freshDossiers.forEach(d => batch.set(dossiersRef.doc(d.id), { ...d, _v: 1 }));
      batch.commit().catch(err => console.error("Aanmaken basisdossiers mislukt:", err));
      return; // onSnapshot vuurt meteen opnieuw, met de net opgeslagen data
    }
    laatsteHoofdData = snap.data();
    hoofdKlaar = true;
    verwerk();
  }, (err) => {
    console.error("Firestore-verbinding verloren:", err);
    dbFout = true;
    render();
  });

  dossiersRef.onSnapshot((snap) => {
    const lijst = [];
    const nieuweVersies = {};
    const nieuweBaseline = {};
    snap.forEach(docSnap => {
      const ruw = docSnap.data();
      const zonderVersie = { ...ruw };
      delete zonderVersie._v;
      nieuweVersies[docSnap.id] = ruw._v || 0;
      // Onafhankelijke kopie als vergelijkingsbasis in DB.save hierboven — NIET hetzelfde object
      // als wat hieronder in "lijst" komt (dat wordt db.dossiers en wordt rechtstreeks door de UI
      // gemuteerd; zouden dat hetzelfde object zijn, dan zou de diff-vergelijking altijd "gelijk"
      // tonen, want beide zouden dan automatisch meeveranderen).
      nieuweBaseline[docSnap.id] = JSON.parse(JSON.stringify(zonderVersie));
      lijst.push(zonderVersie);
    });
    dossiersVersies = nieuweVersies;
    dossiersBijLaatsteSync = nieuweBaseline;
    laatsteDossiersData = lijst;
    dossiersKlaar = true;
    verwerk();
  }, (err) => {
    console.error("Dossiers-synchronisatie verloren:", err);
    dbFout = true;
    render();
  });
}

/* ---------------- session ---------------- */
function getSession(){
  const id = sessionStorage.getItem("rpd_session_member");
  if (!id) return null;
  return db.members.find(m => String(m.id) === id) || null;
}
// Leiding met adminrechten mag dossiers volledig bewerken. "Leiding" wordt nu gelezen als: heeft
// minstens één toewijzing met rol "leiding" (ongeacht in welke eenheid).
function isAdmin(session){
  return !!(session && session.admin === true && (session.toewijzingen || []).some(t => t.rol === "leiding"));
}
// Mag deze sessie het dossier zelf (overzicht, betrokkenen, voertuigen) bewerken/verwijderen?
// Admin mag dat altijd. Daarnaast mag leiding van de eigen eenheid (bv. AE-leiding bij een
// AE-dossier) voortaan ook haar eigen dossiers volledig bewerken &mdash; leiding van de ANDERE
// eenheid blijft hier buiten.
function magDossierBewerken(dossierObj, session){
  if (!session) return false;
  if (isAdmin(session)) return true;
  if (!dossierObj) return false;
  return eenhedenMetLeidingVan(session).includes(dossierObj.eenheid || "recherche");
}
// Een admin mag élk verslag bewerken/verwijderen. Daarnaast mag de auteur van een verslag ook
// zijn eigen verslag nog bewerken (bv. om nadien nog foto's toe te voegen) &mdash; elke wijziging
// blijft gewoon gelogd via logActiviteit, net als bij een admin-wijziging. Oudere documenten (van
// vóór dit auteurId-veld bestond) vallen terug op een naamvergelijking.
// Daarnaast mag leiding van de eigen eenheid (dossierEenheid, bv. "ae") ook élk document binnen
// die eenheid bewerken, niet enkel de documenten die ze zelf opstelden &mdash; net zoals leiding al
// de agenda/acties/ledenbeheer van haar eigen eenheid volledig beheert. Leiding van de ANDERE
// eenheid krijgt hier niets extra (dat dossier hoort toch al niet bij haar eenheid).
function magDocBewerken(doc, session, dossierEenheid){
  if (!session) return false;
  if (isAdmin(session)) return true;
  if (dossierEenheid && eenhedenMetLeidingVan(session).includes(dossierEenheid)) return true;
  if (!doc) return false;
  if (doc.auteurId !== undefined && doc.auteurId !== null) return String(doc.auteurId) === String(session.id);
  return !!doc.auteur && doc.auteur === session.naam;
}
// Een aanvulling (toevoeging bij een document) mag door eender wie toegevoegd worden -- dat is
// net de bedoeling, zodat ook een ander lid later nog iets kan aanvullen bij eens anders verslag.
// Bewerken/verwijderen van een bestaande aanvulling blijft wel beperkt: admin, leiding van de
// eigen eenheid, de hoofdauteur van het document zelf, of wie die aanvulling zelf schreef.
function magAanvullingBewerken(aanvulling, doc, session, dossierEenheid){
  if (!session) return false;
  if (isAdmin(session) || magDocBewerken(doc, session, dossierEenheid)) return true;
  if (!aanvulling) return false;
  if (aanvulling.auteurId !== undefined && aanvulling.auteurId !== null) return String(aanvulling.auteurId) === String(session.id);
  return !!aanvulling.auteur && aanvulling.auteur === session.naam;
}
// Wie mag een NIEUWE aanvulling toevoegen bij dit document? Admin, leiding van de eigen eenheid en
// de auteur van het document zelf mogen dat altijd. Bij een Algemeen verslag, Bijkomende
// informatie, Briefing of Actie-verslag (AE) mag daarnaast eender welk ingelogd lid aanvullen
// &mdash; dat zijn de "open" verslagtypes. Bij een specialisatieverslag (OBN/CSI/GO) mag een lid
// enkel aanvullen als het ook effectief die specialisatie/rol heeft. Bij Beschikbare resultaten,
// TAP-dossier en Bijstandsaanvraag blijft het beperkt tot admin/leiding/auteur: dat zijn de
// "officiële" documenten waar niet zomaar iedereen aan mag toevoegen.
function magAanvullingToevoegen(doc, session, dossierEenheid){
  if (!session) return false;
  if (magDocBewerken(doc, session, dossierEenheid)) return true;
  if (doc.type === "Algemeen verslag" || doc.type === "Bijkomende informatie" || doc.type === "Briefing" || doc.type === "Actie-verslag") return true;
  if (doc.specialisatie) return ((toewijzingVoorEenheid(session, "recherche") || {}).specialisaties || []).includes(doc.specialisatie);
  return false;
}
// Herbruikbare HTML/wiring voor de aanvullingen-sectie, zodat elk documenttype dat aanvullingen
// toelaat (Algemeen verslag, Bijkomende informatie, OBN/CSI/GO, en de admin/auteur-only types)
// dezelfde weergave en dezelfde rechten-logica gebruikt.
function aanvullingenSectieHtml(doc, session, dossierEenheid){
  const aanvullingen = sortChronologisch(doc.aanvullingen || [], x => x.datum, x => x.tijd);
  if (!aanvullingen.length) return "";
  return `
    <div class="hint" style="margin:16px 0 8px">Aanvullingen</div>
    ${aanvullingen.map(a => `
      <div class="pv-loc">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:6px">
          <div style="font-size:11px;color:#8a90a3">${a.datum} &middot; ${a.tijd || ""} ${a.auteur ? "&middot; " + a.auteur : ""}</div>
          ${magAanvullingBewerken(a, doc, session, dossierEenheid) ? `<div style="display:flex;gap:10px;flex:0 0 auto">
            <span class="aanv-edit" data-id="${a.id}" style="font-size:11px;color:var(--gold);cursor:pointer;font-weight:600">Bewerken</span>
            <span class="aanv-del" data-id="${a.id}" style="font-size:11px;color:var(--red);cursor:pointer;font-weight:600">Verwijderen</span>
          </div>` : ""}
        </div>
        <div class="verslag-tekst">${renderSectieTekst(a.tekst)}</div>
        ${fotosGalerijHtml(a.foto_s, "margin-top:10px")}
      </div>`).join("")}
  `;
}
function addAanvullingBtnHtml(doc, session, dossierEenheid){
  return magAanvullingToevoegen(doc, session, dossierEenheid) ? `<button class="btn btn-ghost btn-sm" id="addAanvullingBtn">+ Aanvulling toevoegen</button>` : "";
}
// Zoekt een dossier/document opnieuw op aan de hand van hun ID, in de op dat moment actuele
// (live) db &mdash; in plaats van te vertrouwen op een object-verwijzing die al een tijdje
// vastgehouden wordt (bv. in een openstaand formulier). Dat laatste is nodig omdat de volledige
// "db" bij elke Firestore-synchronisatie vervangen wordt door een compleet nieuwe boom (zie
// startDbSync): zodra dat gebeurt terwijl iemand een formulier open heeft staan &mdash; bv. omdat
// een collega ondertussen iets anders in hetzelfde dossier opslaat, of gewoon doordat je eigen
// vorige opslag met een korte vertraging terug binnenkomt &mdash; houdt dat formulier nog de OUDE,
// losstaande objecten vast. Een wijziging daarop doorvoeren en dan gewoon "DB.save(db)" aanroepen
// zou die wijziging stil verliezen (de huidige, ondertussen al vervangen "db" wordt dan immers
// opnieuw opgeslagen, zonder de wijziging): exact de "soms wel, meestal niet"-opslagbug bij
// aanvullingen. Door dossier/document/aanvulling vlak vóór het opslaan opnieuw op te zoeken via
// hun ID, wordt altijd op de actuele versie gewerkt.
function vindLeefDossier(dossierId){
  return (db.dossiers || []).find(x => x.id === dossierId) || null;
}
function vindLeefDoc(dossierId, docId){
  const dossierObj = vindLeefDossier(dossierId);
  if (!dossierObj) return null;
  const doc = (dossierObj.documenten || []).find(x => x.id === docId);
  return doc ? { dossierObj, doc } : null;
}
// Zelfde reden/patroon als vindLeefDoc hierboven, maar dan voor een betrokkene of voertuig.
function vindLeefBetrokkene(dossierId, betrokkeneId){
  const dossierObj = vindLeefDossier(dossierId);
  if (!dossierObj) return null;
  const betrokkene = (dossierObj.betrokkenen || []).find(x => x.id === betrokkeneId);
  return betrokkene ? { dossierObj, betrokkene } : null;
}
function vindLeefVoertuig(dossierId, voertuigId){
  const dossierObj = vindLeefDossier(dossierId);
  if (!dossierObj) return null;
  const voertuig = (dossierObj.voertuigen || []).find(x => x.id === voertuigId);
  return voertuig ? { dossierObj, voertuig } : null;
}
// Zelfde reden/patroon, maar voor een lid (db.members zit niet onder een dossier).
function vindLeefMember(memberId){
  return db.members.find(x => x.id === memberId) || null;
}
// Zelfde reden/patroon, maar voor een agendapunt (db.agenda zit, net als db.members, niet onder
// een dossier).
function vindLeefAgendaItem(agendaId){
  return (db.agenda || []).find(x => x.id === agendaId) || null;
}
// Zelfde reden/patroon, maar voor een mededeling.
function vindLeefMededeling(mededelingId){
  return (db.mededelingen || []).find(x => x.id === mededelingId) || null;
}
function wireAanvullingenKnoppen(doc, dossierObj, session){
  const dossierId = dossierObj.id, docId = doc.id;
  const addBtn = document.getElementById("addAanvullingBtn");
  if (addBtn) addBtn.addEventListener("click", () => {
    const live = vindLeefDoc(dossierId, docId);
    if (!live){ alert("Dit document bestaat niet meer (mogelijk ondertussen verwijderd)."); closeModal(); render(); return; }
    closeModal();
    openAanvullingForm(live.doc, live.dossierObj, session);
  });
  document.querySelectorAll(".aanv-edit").forEach(span => span.addEventListener("click", () => {
    const live = vindLeefDoc(dossierId, docId);
    if (!live){ alert("Dit document bestaat niet meer (mogelijk ondertussen verwijderd)."); closeModal(); render(); return; }
    const aanvulling = (live.doc.aanvullingen || []).find(a => a.id === span.dataset.id);
    if (!aanvulling){ alert("Deze aanvulling bestaat niet meer (mogelijk ondertussen verwijderd)."); openDocDetail(live.doc, live.dossierObj, session); return; }
    closeModal();
    openAanvullingForm(live.doc, live.dossierObj, session, aanvulling);
  }));
  document.querySelectorAll(".aanv-del").forEach(span => span.addEventListener("click", () => {
    confirmModal("Deze aanvulling verwijderen?", () => {
      const live = vindLeefDoc(dossierId, docId);
      if (!live){ alert("Dit document bestaat niet meer (mogelijk ondertussen verwijderd)."); closeModal(); render(); return; }
      const target = (live.doc.aanvullingen || []).find(a => a.id === span.dataset.id);
      if (!target){ openDocDetail(live.doc, live.dossierObj, session); return; }
      (target.foto_s || []).forEach(verwijderFoto);
      live.doc.aanvullingen = live.doc.aanvullingen.filter(x => x !== target);
      logActiviteit(session, "Aanvulling verwijderd", live.dossierObj.naam);
      DB.save(db);
      openDocDetail(live.doc, live.dossierObj, session);
    });
  }));
}
// Leiding (admin of niet) en hoofdrechercheur mogen het Beheer-tabblad zien; binnen Beheer zelf
// bepalen de specifieke functies verder wat ze precies mogen (zie beheerLeden/openMemberForm).
function magBeheerZien(session){
  return heeftRol(session, ["leiding", "hoofdrechercheur"]);
}
// Geeft een Promise<boolean> terug (ipv rechtstreeks true/false): de code wordt nu via een
// gericht get()-op-exacte-sleutel bij Firestore opgevraagd (zie toegangscodesRef hierboven) in
// plaats van lokaal in een al-binnengehaalde lijst te zoeken, dus dit kan niet meer synchroon.
function login(code){
  if (!toegangscodesRef) return Promise.resolve(false);
  const normCode = code.trim().toUpperCase();
  if (!normCode) return Promise.resolve(false);
  return toegangscodesRef.doc(normCode).get().then(docSnap => {
    if (!docSnap.exists) return false;
    const memberId = docSnap.data().memberId;
    sessionStorage.setItem("rpd_session_member", String(memberId));
    // "Laatst actief" wordt enkel hier, één keer per aanmelding, bijgewerkt (niet bij elke klik) —
    // zie het persoonlijk profiel.
    const m = db.members.find(x => x.id === memberId);
    if (m){ m.laatstActief = nuAlsDatumTijd(); DB.save(db); }
    return true;
  }).catch(err => {
    console.error("Inloggen mislukt:", err);
    return false;
  });
}
function logout(){
  sessionStorage.removeItem("rpd_session_member");
  sluitMeldingenDropdown();
  meldingenOpen = false;
  sluitOnlineBelDropdown();
  onlineBelOpen = false;
  view = { tab: "overons" };
  render();
}

/* ---------------- "Wie is online"-belletje ---------------- */
// Zie onlineRef hierboven voor waarom dit een eigen collectie is i.p.v. een veld in het hoofddocument.
// Een lid telt als online zolang zijn laatste heartbeat niet ouder is dan dit interval.
const ONLINE_STALE_MS = 3 * 60 * 1000;
const ONLINE_HEARTBEAT_MS = 60 * 1000;
// Lid-ID (string) waarvoor de heartbeat/listener hieronder momenteel actief zijn, of null. Dient om
// zorgVoorOnlinePresence() (aangeroepen bij elke render()) te laten zien of er al dan niet iets moet
// starten/stoppen, zonder bij elke render opnieuw een interval/listener op te zetten.
let onlinePresenceActiefVoor = null;
let onlineHeartbeatTimer = null;
let onlineStaleTimer = null;
let onlineListenerUnsub = null;
// { ledId(string): { naam, laatstActief(ms) } } — bijgehouden via abonneerOpOnlineLeden hieronder.
let dbOnlineLeden = {};
function stuurOnlineHeartbeat(session){
  if (!onlineRef || !session) return;
  onlineRef.doc(String(session.id)).set({
    naam: session.naam,
    laatstActief: firebase.firestore.FieldValue.serverTimestamp()
  }).catch(err => console.error("Online-heartbeat mislukt:", err));
}
function onlineVisibilityHandler(){
  if (document.visibilityState !== "visible") return;
  const session = getSession();
  if (session) stuurOnlineHeartbeat(session);
}
function abonneerOpOnlineLeden(){
  if (onlineListenerUnsub || !onlineRef) return;
  onlineListenerUnsub = onlineRef.onSnapshot(snap => {
    const nieuw = {};
    snap.forEach(doc => {
      const data = doc.data();
      nieuw[doc.id] = {
        naam: data.naam,
        // Vlak na het (her)schrijven van een heartbeat komt serverTimestamp() hier lokaal nog even
        // als "null" door, vóór de server bevestigt (zie stuurOnlineHeartbeat). Dat NIET als "0"
        // (oeroud, dus eruit gefilterd) behandelen — anders viel je zelf elke minuut even uit de
        // balk tot de bevestiging binnen was, wat de balk liet verspringen. Een onbevestigde
        // timestamp is per definitie net geschreven, dus gewoon als "nu" behandelen.
        laatstActief: (data.laatstActief && data.laatstActief.toMillis) ? data.laatstActief.toMillis() : Date.now()
      };
    });
    dbOnlineLeden = nieuw;
    renderNav();
  }, err => console.error("Online-leden-synchronisatie verloren:", err));
}
function startOnlinePresence(session){
  onlinePresenceActiefVoor = String(session.id);
  stuurOnlineHeartbeat(session);
  abonneerOpOnlineLeden();
  if (!onlineHeartbeatTimer){
    onlineHeartbeatTimer = setInterval(() => {
      const s = getSession();
      if (s) stuurOnlineHeartbeat(s);
    }, ONLINE_HEARTBEAT_MS);
  }
  // Periodiek de navigatie laten her-renderen zodat iemand die stopte met heartbeats sturen (tab
  // dicht, verbinding weg) ook zonder nieuwe Firestore-snapshot na ONLINE_STALE_MS uit de "wie is
  // online"-lijst verdwijnt.
  if (!onlineStaleTimer) onlineStaleTimer = setInterval(renderNav, 30000);
  document.addEventListener("visibilitychange", onlineVisibilityHandler);
}
function stopOnlinePresence(){
  if (onlineHeartbeatTimer){ clearInterval(onlineHeartbeatTimer); onlineHeartbeatTimer = null; }
  if (onlineStaleTimer){ clearInterval(onlineStaleTimer); onlineStaleTimer = null; }
  document.removeEventListener("visibilitychange", onlineVisibilityHandler);
  if (onlineListenerUnsub){ onlineListenerUnsub(); onlineListenerUnsub = null; }
  // Best-effort: eigen document meteen weg bij afmelden, i.p.v. te wachten tot het vanzelf
  // "verouderd" raakt (ONLINE_STALE_MS) — lukt dit niet (bv. geen verbinding meer), dan verdwijnt
  // het sowieso vanzelf na die termijn.
  if (onlinePresenceActiefVoor && onlineRef) onlineRef.doc(onlinePresenceActiefVoor).delete().catch(() => {});
  onlinePresenceActiefVoor = null;
  dbOnlineLeden = {};
}
// Start/stopt de heartbeat + listener hierboven in functie van de huidige sessie — aangeroepen bij
// elke render() (zie hieronder), dus dit moet goedkoop zijn als er niets veranderd is.
function zorgVoorOnlinePresence(session){
  const id = session ? String(session.id) : null;
  if (id === onlinePresenceActiefVoor) return;
  if (onlinePresenceActiefVoor !== null) stopOnlinePresence();
  if (id !== null) startOnlinePresence(session);
}
// Lijst van momenteel online leden ([id, {naam, laatstActief}][], op naam gesorteerd) — gebruikt
// door renderOnlineBel hieronder (zie renderNav).
function actieveOnlineLeden(){
  const nu = Date.now();
  return Object.entries(dbOnlineLeden)
    .filter(([, v]) => (nu - v.laatstActief) < ONLINE_STALE_MS)
    .sort(([, a], [, b]) => (a.naam || "").localeCompare(b.naam || ""));
}

/* ---------------- view state ---------------- */
// Eerste scherm: "Home" (overzicht + mededelingen) voor wie al aangemeld is bij het (her)laden van
// de pagina (bv. na een refresh), anders de publieke "Over ons"-infopagina.
let view = { tab: (getSession() ? "home" : "overons"), dossierId: null, dossierTab: "tijdlijn" };

function go(tab, extra){
  view = Object.assign({ tab }, extra || {});
  render();
}

/* ---------------- diepe link naar een dossier/document/agendapunt (bv. vanuit een Discord-melding) ---------------- */
// Ontleedt "#dossier=<id>&doc=<id>" (doc optioneel) of "#agenda=<id>" uit de URL bij het opstarten
// van de app. Wordt maar één keer ingelezen; de effectieve navigatie gebeurt pas zodra zowel de
// database als een sessie klaarstaan (zie render() en de login-flow in openLoginModal hieronder),
// en wordt nadien gewist zodat een latere her-render (bv. door een nieuwe Firestore-synchronisatie)
// niet opnieuw naar hetzelfde doel springt.
let pendingDeepLink = parseDeepLinkHash();
function parseDeepLinkHash(){
  const hash = (location.hash || "").replace(/^#/, "");
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const dossierId = params.get("dossier");
  if (dossierId) return { dossierId, docId: params.get("doc") || null };
  const agendaId = params.get("agenda");
  if (agendaId) return { agendaId };
  return null;
}
// Bouwt de deelbare link zelf op (zie genereerDiscordMelding/genereerAgendaDiscordMelding). Vast
// adres van het portaal zelf, in plaats van de huidige locatie van de pagina: zo blijft de link
// altijd correct, ook als de app ooit via een ander adres (bv. een preview-omgeving) bekeken
// wordt. Ofwel dossierObj (+ optioneel doc) meegeven, ofwel enkel een agendaId.
function portaalLink(dossierObj, doc, agendaId){
  let hash;
  if (agendaId){
    hash = "#agenda=" + encodeURIComponent(agendaId);
  } else {
    hash = "#dossier=" + encodeURIComponent(dossierObj.id);
    if (doc && doc.id) hash += "&doc=" + encodeURIComponent(doc.id);
  }
  return PORTAAL_BASIS_URL + hash;
}
const PORTAAL_BASIS_URL = "https://unemi10.github.io/recherche-ae-portaal/";
// Past een eventuele pendingDeepLink toe zodra er een sessie is: navigeert naar het juiste
// dossier/document of agendapunt. Geeft true terug als er effectief iets toegepast werd.
function pasPendingDeepLinkToe(session){
  if (!pendingDeepLink) return false;
  const doel = pendingDeepLink;
  pendingDeepLink = null;
  history.replaceState(null, "", location.pathname + location.search);
  if (doel.agendaId){
    go("agenda");
    setTimeout(() => {
      const rij = document.querySelector(`[data-agenda-id="${doel.agendaId}"]`);
      if (!rij) return;
      // Als het item in het ingeklapte "afgelopen"-blok zit, dat eerst uitklappen, anders zou
      // scrollIntoView niets zichtbaars doen.
      const afgelopenWrap = rij.closest("#agendaAfgelopen");
      if (afgelopenWrap && afgelopenWrap.style.display === "none"){
        const toggle = document.getElementById("toonAfgelopenAgenda");
        if (toggle) toggle.click();
      }
      rij.scrollIntoView({ behavior: "smooth", block: "center" });
      rij.classList.add("agenda-highlight");
      setTimeout(() => rij.classList.remove("agenda-highlight"), 2000);
    }, 50);
    return true;
  }
  const dossierObj = db.dossiers.find(d => d.id === doel.dossierId);
  if (!dossierObj) return false;
  go("dossiers", { dossierId: dossierObj.id, dossierTab: "tijdlijn" });
  if (doel.docId){
    const doc = (dossierObj.documenten || []).find(x => x.id === doel.docId);
    if (doc) setTimeout(() => openDocDetail(doc, dossierObj, session), 50);
  }
  return true;
}

/* ---------------- helpers ---------------- */
function el(html){
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstChild;
}
function fmtDateInput(raw){
  const d = String(raw || "").replace(/[^0-9]/g, "").slice(0, 8);
  let out = d.slice(0, 2);
  if (d.length > 2) out += "/" + d.slice(2, 4);
  if (d.length > 4) out += "/" + d.slice(4, 8);
  return out;
}
function nuAlsDatum(){
  const n = new Date();
  const pad = (x) => String(x).padStart(2, "0");
  return `${pad(n.getDate())}/${pad(n.getMonth() + 1)}/${n.getFullYear()}`;
}
function nuAlsDatumTijd(){
  const n = new Date();
  const pad = (x) => String(x).padStart(2, "0");
  return `${nuAlsDatum()} ${pad(n.getHours())}:${pad(n.getMinutes())}`;
}
const MAAND_NAMEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
// Zet de opgeslagen DD/MM-verjaardag om naar een leesbare vorm ("10/10" -> "10 oktober") voor
// weergave op het profiel; het invoerveld zelf (openLedenProfielBewerken) blijft gewoon DD/MM.
function verjaardagWeergave(ddmm){
  if (!ddmm || !/^\d{2}\/\d{2}$/.test(ddmm)) return ddmm || "";
  const dag = parseInt(ddmm.slice(0, 2), 10);
  const maand = parseInt(ddmm.slice(3, 5), 10);
  if (!dag || !maand || maand < 1 || maand > 12) return ddmm;
  return `${dag} ${MAAND_NAMEN[maand - 1]}`;
}
// Is het vandaag de verjaardag van dit lid? Vergelijkt enkel dag/maand (geen jaartal &mdash; dat
// wordt bewust nooit bijgehouden, zie verjaardag-veld).
function isVandaagVerjaardag(ddmm){
  return !!ddmm && nuAlsDatum().slice(0, 5) === ddmm;
}
// "01/12/2026 14:45" (zoals opgeslagen, zie nuAlsDatumTijd) -> "01/12/2026 om 14:45" voor
// weergave op het profiel (en elders waar een datum+tijd leesbaar getoond wordt, bv. de
// examenresultaten); het opgeslagen formaat zelf blijft ongewijzigd. Lege waarde geeft gewoon "" terug
// (i.t.t. laatstActiefWeergave hieronder, die specifiek "Onbekend" toont voor dat ene profielveld).
function datumTijdOmWeergave(waarde){
  if (!waarde) return "";
  const spatie = waarde.indexOf(" ");
  return spatie === -1 ? waarde : waarde.slice(0, spatie) + " om " + waarde.slice(spatie + 1);
}
function laatstActiefWeergave(waarde){
  if (!waarde) return "Onbekend";
  return datumTijdOmWeergave(waarde);
}
// Centrale activiteitenlog (Beheer &mdash; tabblad "Activiteitenlog"): elke belangrijke mutatie
// (document/dossier/lid/betrokkene/voertuig aanmaken, bewerken of verwijderen) roept dit aan met
// wie het deed, wat er gebeurde en, indien van toepassing, in welk dossier. De lijst wordt
// begrensd op de laatste 300 items zodat het Firestore-document niet onbeperkt aangroeit.
function logActiviteit(session, actie, dossierNaam){
  if (!db.activiteitenlog) db.activiteitenlog = [];
  db.activiteitenlog.unshift({
    tijdstip: nuAlsDatumTijd(),
    actor: (session && session.naam) || "Onbekend",
    actie,
    dossierNaam: dossierNaam || ""
  });
  if (db.activiteitenlog.length > 300) db.activiteitenlog.length = 300;
}
function fmtTimeInput(raw){
  const d = String(raw || "").replace(/[^0-9]/g, "").slice(0, 4);
  let out = d.slice(0, 2);
  if (d.length > 2) out += ":" + d.slice(2, 4);
  return out;
}
// Controleert of een datum-string een volledig ingetypte, kalenderkundig bestaande DD/MM/JJJJ-
// datum is (dus geen 31/02, geen 00/00, geen jaartal buiten een redelijk bereik). Een lege string
// is toegestaan: veel datumvelden zijn optioneel en worden bij opslaan de placeholder "&ndash;".
// Een onvolledig ingetypte datum (bv. nog maar "12/3") is wél ongeldig: die mag niet stilletjes
// als "12/03/....." bewaard worden.
function datumIsGeldig(str){
  const s = String(str || "").trim();
  if (!s) return true;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) return false;
  const dd = +m[1], mm = +m[2], yyyy = +m[3];
  if (yyyy < 1900 || yyyy > 2200) return false;
  const dt = new Date(yyyy, mm - 1, dd);
  return dt.getFullYear() === yyyy && dt.getMonth() === mm - 1 && dt.getDate() === dd;
}
// Zelfde soort controle voor UU:MM (uren 00-23, minuten 00-59). Ook hier is leeg toegestaan.
function tijdIsGeldig(str){
  const s = String(str || "").trim();
  if (!s) return true;
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) return false;
  const hh = +m[1], mi = +m[2];
  return hh <= 23 && mi <= 59;
}
// Zet live een rode rand op een datum/tijd-veld zodra de ingetypte waarde volledig lijkt
// (8 cijfers voor een datum, 4 voor een tijd) maar toch ongeldig is &mdash; blokkeert het typen
// zelf niet. Het echte tegenhouden van opslaan gebeurt per formulier met datumIsGeldig/tijdIsGeldig.
function markeerVeldGeldigheid(input, waarde, isGeldigFn){
  const cijfers = String(waarde || "").replace(/[^0-9]/g, "").length;
  const verwacht = isGeldigFn === tijdIsGeldig ? 4 : 8;
  const toonFout = cijfers >= verwacht && !isGeldigFn(waarde);
  input.classList.toggle("veld-ongeldig", toonFout);
}
// Zet DD/MM/JJJJ (+ optioneel UU:MM) om in een sorteerbare sleutel; onbekende/placeholder-datums (bv. "&ndash;")
// komen achteraan terecht, zodat items met een echte datum altijd chronologisch vooraan staan.
function dateSortKey(datum, tijd){
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(datum || "").trim());
  if (!m) return Infinity;
  const [, dd, mm, yyyy] = m;
  const t = /^(\d{2}):(\d{2})$/.exec(String(tijd || "").trim());
  const hh = t ? t[1] : "00", min = t ? t[2] : "00";
  return Number(yyyy + mm + dd + hh + min);
}
function sortChronologisch(items, getDatum, getTijd){
  return items.map((x, i) => ({ x, i })).sort((a, b) => {
    const diff = dateSortKey(getDatum(a.x), getTijd(a.x)) - dateSortKey(getDatum(b.x), getTijd(b.x));
    return diff !== 0 ? diff : a.i - b.i;
  }).map(e => e.x);
}
// Vaste volgorde van de betrokkene-tags &mdash; zowel in de keuzelijst bij toevoegen als in elke
// weergave (dossierdetail, export) worden betrokkenen zo gegroepeerd getoond.
const BETROKKENE_TAG_VOLGORDE = ["Verdachte", "Slachtoffer", "Bron/Getuige", "Melder", "Andere"];
function sortBetrokkenen(list){
  return list.map((x, i) => ({ x, i })).sort((a, b) => {
    const diff = BETROKKENE_TAG_VOLGORDE.indexOf(a.x.tag) - BETROKKENE_TAG_VOLGORDE.indexOf(b.x.tag);
    return diff !== 0 ? diff : a.i - b.i;
  }).map(e => e.x);
}
// ============================================================
// Lichte tekstopmaak voor verslag-tekstvakken (secties, bevindingen, notities, enz.).
// Opslag blijft gewone platte tekst met simpele markeringen (**vet**, _cursief_, ++onderlijnd++,
// "- " voor een opsomming) zodat de data eenvoudig en leesbaar blijft in Firestore. Weergave
// gebeurt altijd via renderOpgemaakteTekst(), die eerst HTML escaped (veiligheid tegen
// ingetypte tags) en pas daarna de markeringen omzet &mdash; ingetypte HTML verschijnt dus
// gewoon als platte tekst, nooit als actieve opmaak.
// ============================================================
// Fisher-Yates shuffle &mdash; geeft een NIEUWE, willekeurig geordende kopie terug (laat het
// origineel ongemoeid). Gebruikt bij het starten van een examen (zie renderExamenAfleggen) om zowel
// de volgorde van de vragen als, per vraag, de volgorde van de antwoordopties te husselen.
function shuffleArray(arr){
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--){
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function escapeHtml(str){
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function renderOpgemaakteTekst(tekst){
  if (!tekst) return "";
  // Tijdelijke plaatshouder voor een regeleinde ZOLANG we nog binnen hetzelfde opmaakblok zitten
  // (zie hieronder): zo'n plaatshouder is, anders dan een echte "\n", geen regex-regeleinde, en
  // laat "**vet**"/"_cursief_"/"++onderlijnd++" dus ook over meerdere regels/zinnen heen werken
  // (bv. een volledige alinea in één keer cursief maken), in plaats van enkel binnen één regel.
  const NL = "\u0001";
  const inline = (blok) => escapeHtml(blok)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\+\+(.+?)\+\+/g, "<u>$1</u>")
    .replace(/_(.+?)_/g, "<em>$1</em>")
    .split(NL).join("<br>");
  const regels = String(tekst).split("\n");
  const blokken = [];
  regels.forEach(regel => {
    const m = /^\s*-\s+(.*)$/.exec(regel);
    if (m){
      const laatste = blokken[blokken.length - 1];
      if (laatste && laatste.type === "lijst") laatste.items.push(m[1]);
      else blokken.push({ type: "lijst", items: [m[1]] });
    } else {
      const laatste = blokken[blokken.length - 1];
      if (laatste && laatste.type === "regel") laatste.regels.push(regel);
      else blokken.push({ type: "regel", regels: [regel] });
    }
  });
  const html = blokken.map(b => b.type === "lijst"
    ? `<ul>${b.items.map(i => `<li>${inline(i)}</li>`).join("")}</ul>`
    : inline(b.regels.join(NL)) + "<br>"
  ).join("");
  return html.replace(/<br>$/, "");
}
// Past een inline opmaakmarkering (bv. **...**) toe op de huidige selectie in de textarea. Staat
// de selectie (of de tekst er net buiten) al tussen diezelfde markeringen, dan wordt de opmaak er
// net afgehaald in plaats van een tweede keer toegevoegd &mdash; zo werkt nogmaals klikken/
// nogmaals de sneltoets indrukken als een echte aan/uit-schakelaar, zoals in Word of Google Docs.
function toggleInlineOpmaak(textarea, before, after){
  textarea.focus();
  const start = textarea.selectionStart, end = textarea.selectionEnd;
  const waarde = textarea.value;
  const voorMatch = waarde.slice(Math.max(0, start - before.length), start) === before;
  const naMatch = waarde.slice(end, end + after.length) === after;
  if (voorMatch && naMatch){
    const nieuweStart = start - before.length;
    const nieuweEnd = end + after.length;
    textarea.value = waarde.slice(0, nieuweStart) + waarde.slice(start, end) + waarde.slice(nieuweEnd);
    textarea.selectionStart = nieuweStart;
    textarea.selectionEnd = nieuweStart + (end - start);
  } else {
    const selectie = waarde.slice(start, end) || "tekst";
    const vervanging = before + selectie + after;
    textarea.value = waarde.slice(0, start) + vervanging + waarde.slice(end);
    textarea.selectionStart = start + before.length;
    textarea.selectionEnd = start + before.length + selectie.length;
  }
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}
// Voegt een balkje met opmaakknoppen toe vlak voor de meegegeven textarea, en koppelt meteen ook
// de bijhorende sneltoetsen (Ctrl+B/I/U, of Cmd+B/I/U op Mac) aan diezelfde textarea. Werkt op de
// tekstselectie van de gebruiker (of voegt markeringen rond de cursor in als er niets
// geselecteerd is) en stuurt daarna een "input"-event, zodat de bestaande input-listener
// op de textarea de state gewoon bijwerkt &mdash; geen aparte opslaglogica nodig per aanroepplaats.
function maakOpmaakToolbar(textarea){
  const bar = document.createElement("div");
  bar.className = "opmaak-toolbar";
  const knoppen = [
    { html: "<b>V</b>", titel: "Vet (Ctrl+B)", before: "**", after: "**", sneltoets: "b" },
    { html: "<i>I</i>", titel: "Cursief (Ctrl+I)", before: "_", after: "_", sneltoets: "i" },
    { html: "<u>O</u>", titel: "Onderlijnd (Ctrl+U)", before: "++", after: "++", sneltoets: "u" },
    { html: "&bull;", titel: "Opsomming", lijst: true }
  ];
  knoppen.forEach(k => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "opmaak-btn";
    btn.title = k.titel;
    btn.innerHTML = k.html;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (k.lijst){
        textarea.focus();
        const start = textarea.selectionStart, end = textarea.selectionEnd;
        const waarde = textarea.value;
        const voorRegelStart = waarde.lastIndexOf("\n", start - 1) + 1;
        let naRegelEnd = waarde.indexOf("\n", end);
        if (naRegelEnd === -1) naRegelEnd = waarde.length;
        const blok = waarde.slice(voorRegelStart, naRegelEnd);
        const nieuwBlok = blok.split("\n").map(r => /^\s*-\s+/.test(r) ? r : (r ? "- " + r : r)).join("\n");
        textarea.value = waarde.slice(0, voorRegelStart) + nieuwBlok + waarde.slice(naRegelEnd);
        textarea.selectionStart = voorRegelStart;
        textarea.selectionEnd = voorRegelStart + nieuwBlok.length;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        toggleInlineOpmaak(textarea, k.before, k.after);
      }
    });
    bar.appendChild(btn);
  });
  textarea.addEventListener("keydown", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    const knop = knoppen.find(k => !k.lijst && k.sneltoets === e.key.toLowerCase());
    if (!knop) return;
    e.preventDefault();
    toggleInlineOpmaak(textarea, knop.before, knop.after);
  });
  textarea.parentNode.insertBefore(bar, textarea);
  return bar;
}
// Hangt een opmaakbalkje boven elke textarea met de opgegeven CSS-klasse binnen "container".
// Wordt na elke render_() van een formulier aangeroepen (net als de andere wireEvents-stappen).
function wireOpmaakToolbars(container, selector){
  container.querySelectorAll(selector).forEach(ta => {
    if (ta.dataset.opmaakGewired) return;
    ta.dataset.opmaakGewired = "1";
    maakOpmaakToolbar(ta);
  });
}

// ============================================================
// Rijke tekst (Quill) voor documentsecties en opleiding/handleiding &mdash; Fase 2 van de door de
// gebruiker gevraagde uitbreiding (zie Fase 1 hierboven: in-/uitklappen en herordenen van secties).
// Bewust NIET toegepast op andere vrije-tekstvelden (bio, samenvatting, signalement, notities,
// bevindingen, aanvullingen, locaties van een OBN/CSI/GO-verslag): enkel de "secties"-structuur van
// openSimpleDocForm en openHandleidingEditForm, zoals afgesproken.
//
// Opslagformaat: bestaande/oude secties blijven platte tekst met de lichte "**vet**"-markup (zie
// renderOpgemaakteTekst hierboven); zodra een sectie via de nieuwe Quill-editor bewerkt en
// opgeslagen wordt, wordt het veld voortaan als (gesaniteerde) HTML bewaard. tekstIsHtml() maakt
// hierin het onderscheid bij het weergeven, zodat beide formaten door elkaar kunnen blijven bestaan
// zonder migratiestap: oude secties blijven gewoon tonen zoals voorheen tot ze opnieuw bewaard worden.
function tekstIsHtml(tekst){
  return /<[a-z][\s\S]*>/i.test(tekst || "");
}
// Enkel de URI-schema's die we echt nodig hebben: gewone links, mailto, "fotoref:" (de lichte
// foto-ID-verwijzing die ingevoegde afbeeldingen voortaan gebruiken i.p.v. hun volledige base64,
// zie kiesEnVoegAfbeeldingToe) en, voor oudere/nog niet opnieuw-opgeslagen secties, de base64
// data-URL's van vóór die wijziging. Alles andere (bv. javascript:) wordt door DOMPurify sowieso
// al geweerd, maar dit sluit het nog explicieter uit.
const SECTIE_HTML_URI_REGEX = /^(?:(?:https?|mailto|fotoref):|data:image\/(?:png|jpe?g|gif|webp);base64,|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;
function sanitizeSectieHtml(html){
  if (typeof DOMPurify === "undefined") return escapeHtml(html);
  return DOMPurify.sanitize(html || "", {
    ALLOWED_TAGS: ["p", "br", "strong", "em", "u", "s", "h2", "h3", "h4", "ul", "ol", "li", "blockquote", "a", "img", "span"],
    // "style" staat enkel toegelaten zodat de breedte/hoogte die je via de sleephoek van een
    // afbeelding instelt (zie de CSS "resize" op .sec-quill img) bewaard blijft &mdash; DOMPurify
    // weert zelf al gevaarlijke constructies (bv. "javascript:" of "expression()") binnenin style.
    // "width" staat ERNAAST toegelaten (als gewoon HTML-attribuut, niet enkel als style): Quill's
    // eigen Image-opmaak herkent bij het terug inlezen van HTML (dangerouslyPasteHTML, zie
    // wireSectieQuillEditor) enkel dit attribuut, geen inline style — zonder dit attribuut in de
    // toegelaten lijst zou DOMPurify het hier alweer wegfilteren vóór Quill het ooit te zien krijgt,
    // en zou een versleepte afbeelding bij het heropenen van de editor terugspringen naar haar
    // oorspronkelijke grootte (ook al bleef de style-breedte wél correct in de leesweergave).
    ALLOWED_ATTR: ["href", "target", "rel", "src", "alt", "class", "style", "width"],
    ALLOWED_URI_REGEXP: SECTIE_HTML_URI_REGEX
  });
}
// Centrale weergavefunctie voor sectie-tekst: toont nieuwe (Quill-)HTML gesaniteerd en met de
// Quill-leesstijl (.ql-editor), of valt terug op de bestaande renderOpgemaakteTekst() voor oudere,
// nog niet-gemigreerde platte tekst. Overal waar voorheen renderOpgemaakteTekst(s.tekst) stond voor
// een sectie, staat voortaan renderSectieTekst(s.tekst) &mdash; de aanroeper blijft zelf verantwoordelijk
// voor de omringende .verslag-tekst-wrapper, net als voorheen.
function renderSectieTekst(tekst){
  if (!tekst) return "";
  if (tekstIsHtml(tekst)) return `<div class="ql-editor sectie-rijke-tekst">${sanitizeSectieHtml(tekst)}</div>`;
  return renderOpgemaakteTekst(tekst);
}
// Verwijdert opmaaktags om te beoordelen of een Quill-sectie "leeg" is (bv. enkel "<p><br></p>" nadat
// alle tekst weer gewist werd) &mdash; zonder dit zou zo'n sectie bij het opslaan als "niet-leeg"
// beschouwd worden (de ruwe HTML-string is immers niet leeg) en als een spookstuk blijven hangen.
// Een afbeelding telt hierbij OOK als "niet-leeg", ook als er verder geen zichtbare tekst bij
// staat &mdash; anders zou een sectie die enkel uit een ingevoegde foto bestaat (geen enkel
// tekstteken) hier als leeg beschouwd en dus stilzwijgend gewist worden bij het opslaan.
function sectieTekstTrim(tekst){
  if (!tekst) return "";
  if (tekstIsHtml(tekst)){
    if (/<img[\s/>]/i.test(tekst)) return tekst.trim();
    const kaal = tekst.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
    return kaal ? tekst.trim() : "";
  }
  return String(tekst).trim();
}
// Opmaakbalk voor de Quill-editor van een sectie: koppen, vet/cursief/onderlijnd, uitlijning,
// lijsten, citaat, link, afbeelding. Tabellen zitten er bewust niet bij: Quill ondersteunt dat niet
// uit zichzelf, en deze app heeft geen bundelaar om een extra tabel-module via npm toe te voegen
// &mdash; enkel via CDN zou te broos zijn. Ongedaan maken (Ctrl+Z/Ctrl+Y) werkt automatisch via
// Quill's history-module.
// De uitlijnknoppen (links/centraal/rechts/uitgevuld) werken op het hele blok (alinea of kop) waar
// de cursor in staat &mdash; dat geldt dus ook voor een afbeelding die als enige inhoud op haar eigen
// regel staat: die centreert/verschuift gewoon mee met de uitlijning van die regel, zonder dat
// daar aparte knoppen voor nodig zijn. Dit is Quill's eigen ingebouwde "align"-opmaak (via de
// ql-align-*-klassen uit quill.snow.css, dat al globaal ingeladen is), dus geen extra registratie nodig.
// Let op: "justify" (uitvullen) zit hier bewust NIET bij { align: [...] } &mdash; uitgevulde tekst
// (ql-align-justify) bleek in de read-only weergave (.verslag-tekst) een horizontale scrollbar te
// veroorzaken (een gekend soort renderbug bij text-align:justify, waarschijnlijk door
// sub-pixel-afronding bij het spreiden van de woordspaties net tegen de kaartrand aan). Linksuitlijnen
// in plaats van uitvullen heeft dat euvel niet en blijft prima leesbaar, dus die derde keuze is
// simpelweg geschrapt i.p.v. een fragiele CSS-workaround erbovenop te stapelen. Reeds opgeslagen
// ql-align-justify-inhoud (van vóór deze wijziging) wordt in style.css alsnog teruggezet naar
// links uitgelijnd, zodat de scrollbar ook daar meteen verdwijnt.
const SECTIE_QUILL_TOOLBAR = [
  [{ header: [2, 3, 4, false] }],
  ["bold", "italic", "underline"],
  [{ align: ["", "center", "right"] }],
  [{ list: "ordered" }, { list: "bullet" }],
  ["blockquote", "link", "image"],
  ["clean"]
];
// Quill's ingebouwde "image"-opmaak controleert zelf, bij elke insertEmbed(), of de meegegeven src
// een toegelaten URL-schema heeft (standaard enkel http/https/data) &mdash; alles daarbuiten vervangt
// Quill STILZWIJGEND (geen enkele foutmelding, nergens) door een lege/ongeldige afbeelding. Onze
// eigen "fotoref://<id>"-verwijzing (zie hieronder/hierboven) viel daar dus buiten: de upload zelf
// lukte wel, maar de afbeelding verscheen nooit in de editor. Hier wordt dat schema alsnog expliciet
// toegelaten, één keer bij het laden van de app, voor elke Quill-editor in deze pagina.
if (typeof Quill !== "undefined"){
  const QuillAfbeeldingFormat = Quill.import("formats/image");
  if (QuillAfbeeldingFormat && typeof QuillAfbeeldingFormat.sanitize === "function"){
    const origineleAfbeeldingSanitize = QuillAfbeeldingFormat.sanitize;
    QuillAfbeeldingFormat.sanitize = function(url){
      if (typeof url === "string" && url.indexOf("fotoref://") === 0) return url;
      return origineleAfbeeldingSanitize.call(this, url);
    };
  }
}
// Opent een bestandskiezer, comprimeert de gekozen foto (zelfde functie als de gewone
// foto-bijlagen) en voegt ze als afbeelding rechtstreeks tussen de tekst in, op de cursorpositie.
// Bestandstypes die een doorzichtige achtergrond kunnen hebben (PNG/GIF/WEBP, bv. een logo)
// worden als WEBP gecomprimeerd in plaats van JPEG, zodat die transparantie bewaard blijft &mdash;
// JPEG kent geen transparantie en zou dit anders altijd met een zwarte achtergrond invullen.
// Ondersteunt de browser toevallig geen WEBP-encodering, dan valt toDataURL() vanzelf terug op
// PNG (ook met transparantie, enkel iets groter in bestandsgrootte).
// De gecomprimeerde afbeelding wordt, net als een gewone foto-bijlage, apart opgeslagen in de
// recherche_fotos-collectie in plaats van als base64 rechtstreeks in de sectie-tekst &mdash; anders
// zou een document met een paar ingevoegde afbeeldingen al snel tegen Firestore's limiet van 1 MiB
// per document kunnen aanlopen. In de HTML komt enkel een lichte "fotoref://<id>"-verwijzing te
// staan; hydrateerFotoRef/wireFotoRefHydratatie vullen die overal waar ze getoond wordt weer aan
// met het echte beeld (zie hierboven).
function kiesEnVoegAfbeeldingToe(quill){
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const kanTransparantZijn = /^image\/(png|gif|webp)$/.test(file.type);
    const formaat = kanTransparantZijn ? "image/webp" : "image/jpeg";
    comprimeerFoto(file, 900, 0.75, formaat).then(dataUrl => {
      return uploadFotoDataUrl(dataUrl, getSession()).then(id => {
        fotoCache[id] = dataUrl; // meteen gecached, zodat de hydratatie hieronder geen extra laadbeurt nodig heeft
        const bereik = quill.getSelection(true) || { index: quill.getLength() };
        quill.insertEmbed(bereik.index, "image", "fotoref://" + id, "user");
        quill.setSelection(bereik.index + 1);
      });
    }).catch(err => alert("Kon de afbeelding niet verwerken of opslaan: " + err.message));
  });
  input.click();
}
// Geeft een afbeelding binnen een Quill-editor een eigen slepbaar hoekje om haar grootte aan te
// passen: de browser-eigen CSS "resize"-eigenschap bleek in de praktijk geen (bruikbaar)
// sleephoekje te tonen op een <img> binnen een contenteditable-regio, dus dit bouwt dat zelf na met
// een klein overlay-bolletje. Het bolletje wordt NAAST de afbeelding geplaatst (als broer/zus in
// .ql-container, niet in de contenteditable .ql-editor zelf) zodat het nooit per ongeluk mee
// opgeslagen tekstinhoud wordt, en automatisch mee verdwijnt zodra de editor zelf uit de DOM
// gehaald wordt (bv. bij het sluiten van de modal of een nieuwe render_()) &mdash; er is dus niets
// om zelf op te ruimen. Roept onChange(html) aan het einde van een sleepbeweging op, zodat de
// nieuwe breedte (die als inline style op de afbeelding staat, en dus mee gesaneerd/opgeslagen
// wordt via de bestaande "style"-uitzondering in sanitizeSectieHtml) ook effectief bewaard wordt
// &mdash; zonder dit zou Quill's eigen "text-change"-event niet vanzelf afgaan, want de aanpassing
// gebeurt rechtstreeks op de DOM, niet via Quill's eigen API.
function maakAfbeeldingResizebaar(quill, onChange){
  let actief = null;
  let handle = null;
  function verwijderHandle(){
    if (handle){ handle.remove(); handle = null; }
    if (actief){ actief.classList.remove("sectie-img-actief"); actief = null; }
  }
  function positioneerHandle(){
    if (!actief || !handle || !document.contains(actief)) return verwijderHandle();
    handle.style.left = (actief.offsetLeft + actief.offsetWidth - 7) + "px";
    handle.style.top = (actief.offsetTop + actief.offsetHeight - 7) + "px";
  }
  function toonHandle(img){
    verwijderHandle();
    actief = img;
    actief.classList.add("sectie-img-actief");
    handle = document.createElement("span");
    handle.className = "sectie-img-resize-handle";
    handle.setAttribute("contenteditable", "false");
    quill.container.appendChild(handle);
    positioneerHandle();
    handle.addEventListener("mousedown", startSlepen);
  }
  function startSlepen(e){
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startBreedte = actief.getBoundingClientRect().width;
    let laatsteBreedte = Math.round(startBreedte);
    function onMove(ev){
      laatsteBreedte = Math.max(40, Math.round(startBreedte + (ev.clientX - startX)));
      actief.style.width = laatsteBreedte + "px";
      actief.style.height = "auto";
      positioneerHandle();
    }
    function onUp(){
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      // Naast de inline style (die enkel de live-weergave stuurt) ook het echte HTML-attribuut
      // "width" zetten: Quill's eigen ingebouwde Image-opmaak herkent bij het inlezen van HTML
      // (quill.clipboard.dangerouslyPasteHTML, zie wireSectieQuillEditor) ENKEL de attributen
      // alt/height/width, geen inline CSS-style. Zonder dit attribuut werd de versleepte breedte dus
      // stilzwijgend genegeerd zodra de sectie opnieuw ingeladen werd om te bewerken — de afbeelding
      // sprong dan terug naar haar oorspronkelijke grootte, ook al stond de juiste breedte wél nog
      // steeds (als style) in de opgeslagen HTML en dus correct in de (niet-Quill) leesweergave.
      actief.setAttribute("width", laatsteBreedte);
      // Tijdelijk de selectie-klasse weghalen zodat die niet mee in de opgeslagen HTML terechtkomt
      // (de klasse dient enkel om het gouden kadertje te tonen zolang de afbeelding geselecteerd is).
      actief.classList.remove("sectie-img-actief");
      // dehydrateerFotoRefsVoorOpslag is hier nodig (en niet pas bij de eerstvolgende "text-change"
      // zoals in wireSectieQuillEditor): een sleepbeweging past enkel de inline style van de
      // afbeelding aan via de DOM, zonder dat Quill zelf daarbij een "text-change" afvuurt, dus
      // zonder deze aanroep zou hier anders de volle, gehydrateerde (en dus weer zware) HTML
      // bewaard worden in plaats van de lichte "fotoref://"-verwijzing.
      onChange(dehydrateerFotoRefsVoorOpslag(quill.root.innerHTML));
      actief.classList.add("sectie-img-actief");
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }
  quill.root.addEventListener("click", (e) => {
    if (e.target.tagName === "IMG") toonHandle(e.target); else verwijderHandle();
  });
}
// Zet (indien beschikbaar) een Quill-editor op de meegegeven container, vooringevuld met de huidige
// sectie-tekst (oude platte-tekst-met-markup wordt hierbij automatisch omgezet naar HTML via de
// bestaande renderOpgemaakteTekst-parser, zodat niets verloren gaat). Roept bij elke wijziging
// onChange(html) op, zodat de aanroeper dit gewoon in de eigen state kan bewaren &mdash; net als de
// bestaande "input"-listener op de oude textarea. Geeft true terug als Quill effectief opgezet werd.
function wireSectieQuillEditor(container, tekst, onChange){
  if (typeof Quill === "undefined") return false;
  const quill = new Quill(container, { theme: "snow", modules: { toolbar: SECTIE_QUILL_TOOLBAR } });
  const seedHtml = tekst ? (tekstIsHtml(tekst) ? sanitizeSectieHtml(tekst) : renderOpgemaakteTekst(tekst)) : "";
  if (seedHtml) quill.clipboard.dangerouslyPasteHTML(seedHtml);
  quill.getModule("toolbar").addHandler("image", () => kiesEnVoegAfbeeldingToe(quill));
  quill.on("text-change", () => onChange(dehydrateerFotoRefsVoorOpslag(quill.root.innerHTML)));
  maakAfbeeldingResizebaar(quill, onChange);
  return true;
}
// Zelfde Quill-editor, maar dan voor een gewoon, enkelvoudig tekstveld (bio, samenvatting,
// signalement, notities, bevindingen, reden, ...) in plaats van een herhaalbare sectie. In
// tegenstelling tot de secties-formulieren (die hun eigen state bijhouden en bij elke wijziging
// volledig herrenderen) lezen deze formulieren hun tekstveld vaak gewoon rechtstreeks uit via
// textarea.value op het moment van opslaan, of houden ze via een eigen "input"-listener hun state
// bij. Om dat overal te laten blijven werken zonder elk van die formulieren zelf aan te passen,
// blijft de oorspronkelijke (verborgen) textarea gewoon bestaan: bij elke wijziging in Quill wordt
// haar .value bijgewerkt EN een "input"-event erop gestuurd, zodat zowel het rechtstreeks
// uitlezen bij opslaan als een bestaande "input"-listener precies blijven werken als voorheen.
// Valt terug op de textarea zelf (met de oude opmaakbalk) als Quill niet beschikbaar is.
function wireVeldQuillEditor(container, quillSelector, textareaSelector){
  const wrap = container.querySelector(quillSelector);
  const textarea = container.querySelector(textareaSelector);
  if (!wrap || !textarea) return false;
  const gewired = wireSectieQuillEditor(wrap, textarea.value, (html) => {
    textarea.value = html;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (gewired){
    textarea.style.display = "none";
  } else {
    wrap.style.display = "none";
    maakOpmaakToolbar(textarea);
  }
  return gewired;
}

// ============================================================
// Foto's — elke foto wordt vóór opslag in de browser verkleind/gecomprimeerd en als eigen klein
// document bewaard in de Firestore-collectie "recherche_fotos" (gratis Spark-plan, geen Storage/
// Blaze-abonnement nodig). Overal in dossiers/verslagen wordt enkel het foto-ID bijgehouden
// (in een reeks zoals vroeger het aantal bijgehouden werd); de echte beeldgegevens worden pas
// opgehaald wanneer een foto ook getoond moet worden, en dan in het geheugen gecached.
// ============================================================
function genereerFotoId(){
  return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
// Zelfde soort uniek ID, maar dan voor een aanvulling bij een document (zie verderop bij
// vindLeefDoc/openAanvullingForm waarom dit nodig is).
function genereerAanvullingId(){
  return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
// Zelfde soort unieke ID's, voor betrokkenen/voertuigen (zie vindLeefBetrokkene/vindLeefVoertuig
// hierboven): die hadden voordien geen eigen ID en werden enkel via array-referentie herkend,
// wat kwetsbaar is voor dezelfde "stale db"-opslagbug als bij aanvullingen.
function genereerBetrokkeneId(){
  return "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function genereerVoertuigId(){
  return "v" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function genereerAgendaId(){
  return "ag" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function genereerMededelingId(){
  return "md" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
// Leest een gekozen bestand in, tekent het verkleind op een canvas en levert het resultaat als
// base64 op (ruim voldoende leesbaar voor een dossier, maar typisch maar enkele tientallen tot
// ~150 KB groot, zodat we ruim binnen de gratis Firestore-limieten blijven). Standaard als
// JPEG (kleinst, voor de gewone foto-bijlagen, die toch nooit transparantie hebben &mdash; een
// smartphonefoto bv.), maar optioneel als "image/webp" (behoudt transparantie, met compressie)
// via het vierde argument &mdash; zie kiesEnVoegAfbeeldingToe hieronder, voor afbeeldingen tussen de
// tekst die wél een doorzichtige achtergrond kunnen hebben (bv. een logo als PNG).
function comprimeerFoto(file, maxBreedte, kwaliteit, formaat){
  maxBreedte = maxBreedte || 900;
  kwaliteit = kwaliteit || 0.6;
  formaat = formaat || "image/jpeg";
  return new Promise((resolve, reject) => {
    if (!file.type || !file.type.startsWith("image/")){ reject(new Error("Geen afbeeldingsbestand.")); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error("Kon bestand niet lezen."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Kon de afbeelding niet lezen."));
      img.onload = () => {
        const schaal = Math.min(1, maxBreedte / img.width);
        const w = Math.max(1, Math.round(img.width * schaal));
        const h = Math.max(1, Math.round(img.height * schaal));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL(formaat, kwaliteit));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
// Comprimeert en uploadt een foto als nieuw document; levert het gegenereerde foto-ID op zodra
// het klaar is (dat ID wordt dan ergens in db.* bijgehouden, bv. in een secties[i].fotos-reeks).
function uploadFoto(file, session){
  if (!fotosCollectionRef) return Promise.reject(new Error("Geen databaseverbinding."));
  return comprimeerFoto(file).then(dataUrl => uploadFotoDataUrl(dataUrl, session));
}
// Zelfde opslag als hierboven, maar dan voor een dataURL die al klaar is (bv. het resultaat van de
// profielfoto-cropper hieronder, die zelf al op canvas bijsnijdt/comprimeert) &mdash; hoeft dus niet
// nog eens via comprimeerFoto() uit een bestand ingelezen te worden.
function uploadFotoDataUrl(dataUrl, session){
  if (!fotosCollectionRef) return Promise.reject(new Error("Geen databaseverbinding."));
  const id = genereerFotoId();
  return fotosCollectionRef.doc(id).set({
    data: dataUrl,
    doorId: (session && session.id) || null,
    opTijdstip: new Date().toISOString()
  }).then(() => id);
}
// Verwijdert een foto effectief uit de aparte recherche_fotos-verzameling in Firestore (niet enkel
// de verwijzing ernaar). Fire-and-forget: de gebruiker hoeft hier niet op te wachten, en als het
// toevallig faalt (bv. kort internetprobleem) blijft het hooguit een weeskopie &mdash; geen dataverlies
// aan de kant van de gebruiker, die ziet gewoon dat de foto weg is uit het verslag.
function verwijderFoto(id){
  if (!fotosCollectionRef || !id) return;
  delete fotoCache[id];
  fotosCollectionRef.doc(id).delete().catch(err => console.error("Foto verwijderen uit database mislukt:", err));
}
// Haalt alle "fotoref://<id>"-verwijzingen (ingevoegde Quill-afbeeldingen, zie
// kiesEnVoegAfbeeldingToe) uit een stuk sectie-HTML. Die afbeeldingen zitten niet in een eigen
// fotos/foto_s-reeks (zoals gewone bijlagen), maar verweven in de tekst zelf, dus fotoIdsVanDoc/
// fotoIdsVanDossier hieronder moeten de tekstvelden hier apart op doorzoeken om ze bij het
// verwijderen van een document/dossier ook effectief uit recherche_fotos te halen i.p.v. weeskopie
// te laten.
function fotoRefIdsInTekst(tekst){
  if (!tekst) return [];
  const ids = [];
  const re = /fotoref:\/\/([a-z0-9]+)/g;
  let m;
  while ((m = re.exec(tekst))) ids.push(m[1]);
  return ids;
}
// Verzamelt alle foto-ID's die ergens in één document hangen (hoofdfoto's, per sectie/locatie,
// aanvullingen, de verdachten/pand-foto's van een Bijstandsaanvraag, en nu ook alle inline
// Quill-afbeeldingen in de tekstvelden), zodat ze bij het verwijderen van dat document ook
// effectief uit recherche_fotos gehaald kunnen worden in plaats van weeskopie te worden.
function fotoIdsVanDoc(doc){
  const ids = [];
  if (doc.foto_s) ids.push(...doc.foto_s);
  if (doc.secties) doc.secties.forEach(s => { if (s.fotos) ids.push(...s.fotos); ids.push(...fotoRefIdsInTekst(s.tekst)); });
  if (doc.locaties) doc.locaties.forEach(l => { if (l.foto_s) ids.push(...l.foto_s); ids.push(...fotoRefIdsInTekst(l.tekst)); });
  if (doc.aanvullingen) doc.aanvullingen.forEach(a => { if (a.foto_s) ids.push(...a.foto_s); ids.push(...fotoRefIdsInTekst(a.tekst)); });
  if (doc.verdachtenFotos) ids.push(...doc.verdachtenFotos);
  if (doc.pandFotos) ids.push(...doc.pandFotos);
  ids.push(...fotoRefIdsInTekst(doc.bevindingen));
  ids.push(...fotoRefIdsInTekst(doc.inhoud));
  ids.push(...fotoRefIdsInTekst(doc.reden));
  ids.push(...fotoRefIdsInTekst(doc.verdachtenInfo));
  ids.push(...fotoRefIdsInTekst(doc.pand));
  return ids;
}
// Idem, maar dan alle foto-ID's van een volledig dossier (betrokkenen, voertuigen, en alle
// documenten erin) &mdash; gebruikt bij het volledig verwijderen van een dossier.
function fotoIdsVanDossier(d){
  const ids = [];
  (d.betrokkenen || []).forEach(b => { if (b.fotos) ids.push(...b.fotos); ids.push(...fotoRefIdsInTekst(b.signalement)); });
  (d.voertuigen || []).forEach(v => { if (v.fotos) ids.push(...v.fotos); ids.push(...fotoRefIdsInTekst(v.notities)); });
  (d.documenten || []).forEach(doc => ids.push(...fotoIdsVanDoc(doc)));
  ids.push(...fotoRefIdsInTekst(d.samenvatting));
  return ids;
}
// Vergelijkt de vorige (laatst-gesynchroniseerde) met de nieuwe versie van een dossier en
// verwijdert elke foto &mdash; losse bijlage &oacute;f inline Quill-afbeelding &mdash; die in de
// vorige versie nog voorkwam maar in de nieuwe niet meer. Dat dekt zowel het expliciet verwijderen
// van een bijlage als het verwijderen van een inline afbeelding uit een tekstvak, of het volledig
// verwijderen van zo'n tekstvak/sectie, zonder dat elke plek in de app waar dat kan gebeuren dit
// zelf apart moet bijhouden: dit draait centraal bij elke effectieve dossier-opslag (zie DB.save
// hieronder). Fire-and-forget, net als verwijderFoto zelf: lukt een verwijdering toevallig niet
// (bv. kort internetprobleem), dan blijft het hooguit een weeskopie die de "Opslag"-beheerpagina
// nog altijd kan opruimen &mdash; geen dataverlies voor de gebruiker.
function verwijderWeesFotoIds(oudDossier, nieuwDossier){
  if (!oudDossier) return;
  const oud = fotoIdsVanDossier(oudDossier);
  if (!oud.length) return;
  const nieuw = new Set(fotoIdsVanDossier(nieuwDossier));
  oud.filter(id => !nieuw.has(id)).forEach(verwijderFoto);
}
// Foto-ID's die tijdens het bewerken van een open formulier via het kruisje verwijderd zijn, maar
// pas effectief uit de database gehaald worden als het formulier ook echt opgeslagen wordt (anders
// zou annuleren een foto laten verdwijnen die nog ergens anders aan hing). Wordt bij het openen van
// elk formulier met een foto-widget gereset, en na een geslaagde opslag geleegd/effectief verwijderd.
let pendingVerwijderdeFotoIds = [];
function flushPendingVerwijderdeFotoIds(){
  pendingVerwijderdeFotoIds.forEach(verwijderFoto);
  pendingVerwijderdeFotoIds = [];
}
const fotoCache = {};
// Haalt (eenmalig, niet live) de beeldgegevens van een foto op en roept dan onGeladen(dataUrl) aan;
// bij een reeds gecachete foto gebeurt dat meteen en synchroon. Bestaat de foto niet (meer) in de
// database &mdash; bv. een profielfoto-ID dat (door de ondertussen gefixte bug in
// alleGebruikteFotoIds) ooit als weeskopie verwijderd werd &mdash; of lukt het ophalen niet, dan
// wordt de optionele onNietGevonden aangeroepen zodat de aanroeper een nette terugval kan tonen
// (zie wireAvatars) in plaats van stil niets te doen (een lege/blijvend lege plek).
function laadFoto(id, onGeladen, onNietGevonden){
  if (fotoCache[id]){ onGeladen(fotoCache[id]); return; }
  if (!fotosCollectionRef){ if (onNietGevonden) onNietGevonden(); return; }
  fotosCollectionRef.doc(id).get().then(snap => {
    if (snap.exists){
      fotoCache[id] = snap.data().data;
      onGeladen(fotoCache[id]);
    } else if (onNietGevonden) onNietGevonden();
  }).catch(err => {
    console.error("Foto laden mislukt:", err);
    if (onNietGevonden) onNietGevonden();
  });
}
// Ingevoegde Quill-afbeeldingen (zie kiesEnVoegAfbeeldingToe) worden NIET meer als zware base64
// rechtstreeks in de sectie-HTML bewaard &mdash; dat zou bij genoeg afbeeldingen de Firestore-limiet
// van 1 MiB per document kunnen overschrijden. In de plaats daarvan staat in de HTML enkel een
// lichte verwijzing ("fotoref://<id>") naar het effectieve beeld, dat net als een gewone
// foto-bijlage apart in de recherche_fotos-collectie zit. Deze twee functies vullen zo'n
// verwijzing, waar ze ook in de DOM opduikt (in een Quill-editor bij het openen van een bestaand
// document, of in de alleen-lezen documentweergave), aan met het echte beeld.
function hydrateerFotoRef(img){
  const ref = img.getAttribute("src");
  const id = ref && ref.indexOf("fotoref://") === 0 ? ref.slice("fotoref://".length) : null;
  if (!id || img.dataset.fotorefGeladen) return;
  img.dataset.fotorefGeladen = "1";
  img.dataset.fotoref = id; // blijft bewaard ook nadat src hieronder naar de echte (zware) data wijst,
  // zodat dehydrateerFotoRefsVoorOpslag (zie wireSectieQuillEditor) de lichte verwijzing altijd kan
  // herstellen vóór opslag, ongeacht wat er intussen in de live DOM staat.
  img.removeAttribute("src"); // geen "gebroken afbeelding"-icoontje tonen terwijl we laden
  laadFoto(id,
    (dataUrl) => { img.src = dataUrl; },
    () => { img.alt = "Afbeelding niet gevonden of verwijderd"; }
  );
}
// Keert de hydratatie hierboven om: herstelt bij elke <img data-fotoref="ID"> de lichte
// "fotoref://ID"-verwijzing in haar src, ongeacht wat daar op dat moment staat (bv. de volle
// base64-preview die hydrateerFotoRef erin gezet heeft zodat je tijdens het bewerken gewoon ziet
// wat je hebt ingevoegd). Zonder deze stap zou een "text-change" die na het hydrateren afgaat (bv.
// omdat je nog verder typt in een bestaand, al geopend document) de volledige afbeelding opnieuw
// rechtstreeks in de bewaarde tekst meenemen &mdash; precies het probleem dat dit hele mechanisme
// net moest oplossen. Wordt in wireSectieQuillEditor bij elke "text-change" toegepast, vóór
// onChange(...) de tekst doorgeeft om te bewaren.
function dehydrateerFotoRefsVoorOpslag(html){
  if (!html || html.indexOf("data-fotoref=") === -1) return html;
  const div = document.createElement("div");
  div.innerHTML = html;
  div.querySelectorAll("img[data-fotoref]").forEach(img => {
    img.setAttribute("src", "fotoref://" + img.getAttribute("data-fotoref"));
    img.removeAttribute("data-fotoref");
    // "data-fotoref-geladen" dient enkel als vlag binnen hydrateerFotoRef om een afbeelding niet
    // dubbel te laden binnen dezelfde paginaweergave &mdash; zou die vlag mee opgeslagen worden, dan
    // zou een volgende, verse weergave van dit document (nieuwe pagina, nieuwe DOM-knopen) deze
    // afbeelding ten onrechte als "al geladen" overslaan en dus nooit meer hydrateren.
    img.removeAttribute("data-fotoref-geladen");
  });
  return div.innerHTML;
}
// Eén globale waarnemer voor de volledige pagina (i.p.v. bij elk van de tientallen
// render()/render_()-functies in deze app apart te moeten hydrateren, wat snel een vergeten plek
// zou opleveren): vult automatisch elke "fotoref://"-afbeelding aan zodra ze ergens in de DOM
// verschijnt, in zowel #app als #modal-root (vandaar dat op document.body geluisterd wordt).
function wireFotoRefHydratatie(){
  const scan = (root) => { if (root.querySelectorAll) root.querySelectorAll('img[src^="fotoref://"]').forEach(hydrateerFotoRef); };
  scan(document.body);
  new MutationObserver((mutaties) => {
    mutaties.forEach(m => m.addedNodes.forEach(node => {
      if (node.nodeType !== 1) return;
      if (node.matches && node.matches('img[src^="fotoref://"]')) hydrateerFotoRef(node);
      scan(node);
    }));
  }).observe(document.body, { childList: true, subtree: true });
}
// Een export-/afdrukpagina (zie exporteerDossierAlsPdf/exporteerDocumentAlsPdf verderop) is een
// volledig los browservenster (window.open), dat buiten het bereik van de MutationObserver
// hierboven valt &mdash; zonder deze stap zouden ingevoegde Quill-afbeeldingen daar dus als gebroken
// afbeelding verschijnen. Vervangt daarom elke "fotoref://<id>"-verwijzing in een stuk export-HTML
// rechtstreeks door haar echte base64-data (na die, indien nodig, eerst uit recherche_fotos
// opgehaald te hebben), zodat de exportpagina volledig op zichzelf staat.
function vervangFotoRefsVoorExport(html){
  const ids = [...new Set(fotoRefIdsInTekst(html))];
  if (!ids.length) return Promise.resolve(html);
  return Promise.all(ids.map(id => new Promise(resolve => laadFoto(id, resolve, resolve))))
    .then(() => html.replace(/fotoref:\/\/([a-z0-9]+)/g, (orig, id) => fotoCache[id] || orig));
}
function openFotoLightbox(dataUrl){
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:300;display:flex;align-items:center;justify-content:center;padding:24px;cursor:zoom-out";
  const img = document.createElement("img");
  img.src = dataUrl;
  img.style.cssText = "max-width:100%;max-height:100%;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.5)";
  overlay.appendChild(img);
  overlay.addEventListener("click", () => overlay.remove());
  document.body.appendChild(overlay);
}
// Bewerkbaar foto-widgetje voor in formulieren: toont de al toegevoegde foto's (met een kruisje
// om te verwijderen) plus een "+"-knop om een nieuwe foto te kiezen, comprimeren en uploaden.
// "idsRef" is de array die in de form-state hoort (bv. state.secties[i].fotos) &mdash; wordt in
// place aangepast zodat de bestaande save-logica er niets van hoeft te weten.
// onChange (optioneel, 4e argument) wordt aangeroepen telkens idsRef effectief wijzigt (foto
// toegevoegd of verwijderd) &mdash; enkel nodig voor aanroepers die zelf ook iets anders moeten
// bijwerken zodra de foto's veranderen (bv. de live "Voorbeeld"-kolom en autosave in
// openHandleidingEditForm); overal elders blijft dit gewoon weg (idsRef wordt toch al rechtstreeks
// als array-referentie gedeeld met de aanroeper, dus die ziet de wijziging sowieso bij de
// eerstvolgende render_()/opslaan).
function maakFotoWidget(container, idsRef, session, onChange){
  function tekenen(){
    container.innerHTML = "";
    idsRef.forEach((id, i) => {
      const thumb = document.createElement("div");
      thumb.className = "photothumb";
      thumb.title = "Klik om te verwijderen";
      thumb.style.backgroundSize = "cover";
      thumb.style.backgroundPosition = "center";
      laadFoto(id, (dataUrl) => { thumb.style.backgroundImage = `url(${dataUrl})`; });
      thumb.addEventListener("click", () => { pendingVerwijderdeFotoIds.push(id); idsRef.splice(i, 1); tekenen(); if (onChange) onChange(); });
      container.appendChild(thumb);
    });
    const addBtn = document.createElement("div");
    addBtn.className = "photothumb";
    addBtn.textContent = "+";
    addBtn.title = "Foto toevoegen";
    addBtn.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "file"; input.accept = "image/*";
      input.addEventListener("change", () => {
        const file = input.files[0];
        if (!file) return;
        addBtn.textContent = "…";
        uploadFoto(file, session).then(id => { idsRef.push(id); tekenen(); if (onChange) onChange(); }).catch(err => {
          console.error("Foto uploaden mislukt:", err);
          alert("Foto uploaden mislukt. Controleer je internetverbinding en probeer opnieuw.");
          addBtn.textContent = "+";
        });
      });
      input.click();
    });
    container.appendChild(addBtn);
  }
  tekenen();
}
// Niet-bewerkbare foto-galerij voor in detailweergaves/export: levert eerst lege plaatshouders op
// (de HTML-string) &mdash; roep na het invoegen in de pagina altijd wireFotosGalerij() aan op de
// omliggende container, zodat de echte beeldgegevens alsnog opgehaald en getoond worden.
function fotosGalerijHtml(ids, stijl){
  if (!ids || !ids.length) return "";
  return `<div style="display:flex;gap:8px;flex-wrap:wrap;${stijl || "margin-top:8px"}">${ids.map(id => `<div class="pv-photo" data-foto-id="${id}"></div>`).join("")}</div>`;
}
function wireFotosGalerij(container){
  container.querySelectorAll("[data-foto-id]").forEach(el => {
    const id = el.dataset.fotoId;
    laadFoto(id, (dataUrl) => {
      el.style.backgroundImage = `url(${dataUrl})`;
      el.style.backgroundSize = "cover";
      el.style.backgroundPosition = "center";
      el.style.cursor = "pointer";
      el.addEventListener("click", () => openFotoLightbox(dataUrl));
    });
  });
}
function memberName(id){ const m = db.members.find(x => x.id === id); return m ? m.naam : "?"; }
// Leden met "verborgen: true" komen nergens voor in een lijst, teller of keuzelijst (publieke
// Ledenlijst, Ledenbeheer, Toegangscodes, de "Aanwezigen"-picker, "toewijzen aan"-lijsten,
// statistieken, ...) &mdash; wel blijven ze gewoon inlogbaar en worden hun naam/acties normaal
// getoond via de losse lookups (memberName/memberLabel/getSession/...), die dit NIET filteren.
function zichtbareLeden(){
  return db.members.filter(m => !m.verborgen);
}
// Weergave van een lid-rol (ook "Rechercheur in opleiding") en de bijhorende chipkleur, en
// hetzelfde voor de ledenstatus &mdash; gedeeld tussen de publieke Ledenlijst en Ledenbeheer.
const ROL_LABEL = { leiding: "Leiding", opleiding: "Rechercheur in opleiding", lid: "Rechercheur", hoofdrechercheur: "Hoofdrechercheur" };
// "lid" (Rechercheur/Operator) kreeg eerder chip-bronze, maar die kleur ligt te dicht bij chip-gold
// (allebei een warme bruin/okergele tint) om in één oogopslag Leiding van Rechercheur/Operator te
// onderscheiden. chip-muted-light is een koele blauwgrijze tint, duidelijk los van zowel het goud
// van Leiding als het zilver van Hoofdrechercheur/Teamleider.
const ROL_CHIP_CLASS = { leiding: "chip-gold", opleiding: "chip-pending", lid: "chip-muted-light", hoofdrechercheur: "chip-silver" };
// AE-integratie: de AE heeft een eigen rolindeling (Leiding/Teamleider/Operator i.p.v. de
// Recherche-benamingen) en is opgesplitst in twee afdelingen met elk hun eigen specialisaties en
// roepnaamconventie. Onder de motorkap hergebruiken we dezelfde onderliggende rol-waarden
// (leiding/hoofdrechercheur/lid) &mdash; enkel het label en de keuzelijsten in het formulier
// verschillen per eenheid.
const AE_ROL_LABEL = { leiding: "Leiding", hoofdrechercheur: "Teamleider", lid: "Operator" };
const AE_AFDELING_LABEL = { tactisch: "AE-Tactisch (EAGLE)", interventie: "AE-Interventie (FALCON)" };
// Specialisatie-"groepen": "recherche" (één gezamenlijke lijst) en de 2 AE-afdelingen (elk hun
// eigen lijst). Elke groep is data-gedreven: { key, naam }[], de key onveranderlijk (gebruikt om een
// specialisatie te matchen op een lid se toewijzing, in opleidingsrubrieken, verslagtypes, ...),
// enkel de naam (weergavetekst) kan achteraf aangepast worden via het beheerscherm hieronder.
// Volledig data-gedreven (db.specialisaties resp. db.aeSpecialisaties.tactisch/interventie) &mdash;
// zie DB-migratie voor de initiële waarden (de vroegere OBN/CSI/GO resp. AE_SPECIALISATIES-constante).
const SPECIALISATIE_GROEP_LABEL = { recherche: "Recherche", tactisch: "AE &mdash; Tactisch", interventie: "AE &mdash; Interventie" };
function specialisatieGroepLijst(groep){
  if (groep === "recherche") return db.specialisaties || [];
  return (db.aeSpecialisaties && db.aeSpecialisaties[groep]) || [];
}
function specialisatieGroepLijstVervang(groep, lijst){
  if (groep === "recherche"){ db.specialisaties = lijst; return; }
  if (!db.aeSpecialisaties) db.aeSpecialisaties = {};
  db.aeSpecialisaties[groep] = lijst;
}
// Recherche-specialisaties (kortere naam, overal elders in de app gebruikt waar enkel de Recherche
// relevant is: ledenformulier, toewijzingsformulier, toekenning bij een zelf aangemaakte opleiding).
function alleSpecialisaties(){
  return specialisatieGroepLijst("recherche");
}
// AE-specialisaties van één afdeling, genormaliseerd naar dezelfde { key, naam }-vorm als
// alleSpecialisaties(), zodat de checkbox-rendering hieronder (specialisatieCheckboxenHtml) voor
// beide eenheden identiek kan blijven.
function aeSpecialisatieOpties(afdelingKey){
  return specialisatieGroepLijst(afdelingKey);
}
// Weergavenaam van een specialisatie-key, over alle groepen heen (Recherche + beide AE-afdelingen) —
// gebruikt in chips/tabellen die Recherche- en AE-leden door elkaar tonen. Valt terug op de key zelf
// als de specialisatie intussen verwijderd is (zie verwijderSpecialisatie) — zo blijft een oudere,
// reeds toegekende specialisatie altijd nog iets zinnigs tonen i.p.v. leeg te komen staan.
function specialisatieNaam(key){
  const groepen = ["recherche", "tactisch", "interventie"];
  for (const groep of groepen){
    const s = specialisatieGroepLijst(groep).find(x => x.key === key);
    if (s) return s.naam;
  }
  return key;
}
// Gedeelde checkbox-groep-HTML voor een specialisatiekeuze (lid-/toewijzingsformulier) — opties is
// een { key, naam }[] (zie alleSpecialisaties/aeSpecialisatieOpties), geselecteerd de huidige keys.
function specialisatieCheckboxenHtml(opties, geselecteerd, cls){
  return opties.map(o => `<label style="margin-right:14px;display:inline-block;margin-bottom:6px;font-size:13px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" class="${cls}" value="${escapeHtml(o.key)}" ${geselecteerd.includes(o.key) ? "checked" : ""}> ${escapeHtml(o.naam)}</label>`).join("");
}
// Welke specialisatie-groepen mag deze sessie beheren (toevoegen/hernoemen/verwijderen)? Admin altijd
// alle 3; anders enkel de groep(en) van de eigen dienst: Leiding Recherche -> "recherche", Leiding AE
// -> beide AE-afdelingen (AE-leiding wordt, net als bij magVolgordeBeheren, niet per afdeling
// opgesplitst — wie leiding is in één AE-afdeling, beheert de specialisaties van de hele AE).
function beheerbareSpecialisatieGroepen(session){
  if (isAdmin(session)) return ["recherche", "tactisch", "interventie"];
  const groepen = [];
  if (toewijzingenVoorEenheid(session, "recherche").some(t => t.rol === "leiding")) groepen.push("recherche");
  if (toewijzingenVoorEenheid(session, "ae").some(t => t.rol === "leiding")) groepen.push("tactisch", "interventie");
  return groepen;
}
// Nieuwe specialisatie toevoegen aan een groep (enkel via het beheerscherm, zie
// beheerbareSpecialisatieGroepen). Geeft { ok: true } bij succes, of { ok: false, fout } met een
// boodschap om aan de gebruiker te tonen.
function voegNieuweSpecialisatieToe(groep, naam){
  const schoon = (naam || "").trim();
  if (!schoon) return { ok: false, fout: "Vul een naam in." };
  const lijst = specialisatieGroepLijst(groep);
  if (lijst.some(s => s.naam.toLowerCase() === schoon.toLowerCase())){
    return { ok: false, fout: "Deze specialisatie bestaat al." };
  }
  const key = "spec" + Date.now() + Math.floor(Math.random() * 1000);
  specialisatieGroepLijstVervang(groep, lijst.concat([{ key, naam: schoon }]));
  logActiviteit(getSession(), `Specialisatie "${schoon}" aangemaakt (${SPECIALISATIE_GROEP_LABEL[groep].replace("&mdash;", "-")})`);
  DB.save(db);
  return { ok: true };
}
// Specialisatie hernoemen — enkel de weergavenaam wijzigt, de key (en dus elke bestaande koppeling:
// leden die ze al hebben, opleidingsrubrieken, verslagtypes) blijft onaangeroerd.
function hernoemSpecialisatie(groep, key, nieuweNaam){
  const schoon = (nieuweNaam || "").trim();
  if (!schoon) return { ok: false, fout: "Vul een naam in." };
  const lijst = specialisatieGroepLijst(groep);
  if (lijst.some(s => s.key !== key && s.naam.toLowerCase() === schoon.toLowerCase())){
    return { ok: false, fout: "Deze naam is al in gebruik door een andere specialisatie." };
  }
  const s = lijst.find(x => x.key === key);
  if (!s) return { ok: false, fout: "Specialisatie niet gevonden." };
  const vorigeNaam = s.naam;
  s.naam = schoon;
  logActiviteit(getSession(), `Specialisatie "${vorigeNaam}" hernoemd naar "${schoon}"`);
  DB.save(db);
  return { ok: true };
}
// Verwijdert een specialisatie volledig: zowel uit de keuzelijst (voor de toekomst) als bij elk lid
// dat ze al had of waarvoor ze als kandidaat liep — anders bleef de key als "specxxxxxxx" op de
// ledenlijst/het ledenprofiel staan omdat specialisatieNaam() geen weergavenaam meer kan opzoeken.
function verwijderSpecialisatie(groep, key){
  const naam = specialisatieNaam(key);
  specialisatieGroepLijstVervang(groep, specialisatieGroepLijst(groep).filter(s => s.key !== key));
  (db.members || []).forEach(m => {
    (m.toewijzingen || []).forEach(t => {
      const hoortBijGroep = groep === "recherche" ? t.eenheid === "recherche" : (t.eenheid === "ae" && (t.afdeling || "tactisch") === groep);
      if (!hoortBijGroep) return;
      if (Array.isArray(t.specialisaties)) t.specialisaties = t.specialisaties.filter(s => s !== key);
      if (Array.isArray(t.kandidaatSpecialisaties)) t.kandidaatSpecialisaties = t.kandidaatSpecialisaties.filter(s => s !== key);
    });
  });
  logActiviteit(getSession(), `Specialisatie "${naam}" verwijderd`);
  DB.save(db);
}
// Losstaand beheerscherm voor specialisaties (Leiding/admin-only, zie beheerbareSpecialisatieGroepen),
// bereikbaar vanuit Ledenbeheer. Alle specialisaties — ook de oorspronkelijk ingebakken (OBN/CSI/GO,
// en de AE-specialisaties per afdeling) — kunnen hier hernoemd en verwijderd worden; een
// LRD-opleiding kan een Recherche-specialisatie nadien via "+ Nieuwe opleiding" koppelen.
function openSpecialisatiesBeheerForm(session){
  const groepen = beheerbareSpecialisatieGroepen(session);
  if (!groepen.length) return;
  let huidigeGroep = groepen[0];
  function tekenLijst(){
    const lijst = specialisatieGroepLijst(huidigeGroep);
    openModal(`
      <div class="modal-head"><h2>Specialisaties beheren</h2><button class="modal-close" id="mClose">&times;</button></div>
      ${groepen.length > 1 ? `<div class="field"><label>Groep</label>
        <select id="fGroep">${groepen.map(g => `<option value="${g}" ${g === huidigeGroep ? "selected" : ""}>${SPECIALISATIE_GROEP_LABEL[g]}</option>`).join("")}</select>
      </div>` : ""}
      <div class="hint" style="margin-bottom:12px">${huidigeGroep === "recherche" ? `Recherche-specialisaties. Een specialisatie kan nadien gekoppeld worden aan een opleiding via "+ Nieuwe opleiding".` : `AE-specialisaties (${SPECIALISATIE_GROEP_LABEL[huidigeGroep].replace("AE &mdash; ", "")}).`} Hernoemen verandert enkel de weergavenaam; bestaande koppelingen (leden die ze al hebben) blijven intact.</div>
      <div style="margin-bottom:16px">
        ${lijst.length ? lijst.map(s => `
          <div class="row">
            <div>${escapeHtml(s.naam)}</div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-ghost btn-sm hernoem-spec" data-key="${escapeHtml(s.key)}">Hernoemen</button>
              <button class="btn btn-ghost btn-sm del-spec" data-key="${escapeHtml(s.key)}" style="color:#e05f5f">Verwijderen</button>
            </div>
          </div>
        `).join("") : `<div class="muted" style="font-size:13px">Nog geen specialisaties aangemaakt.</div>`}
      </div>
      <div class="field"><label>Nieuwe specialisatie</label><input id="fNieuweSpec"></div>
      <div style="display:flex;gap:10px"><button class="btn btn-gold" id="addSpecBtn">Toevoegen</button></div>
    `, true);
    document.getElementById("mClose").addEventListener("click", closeModal);
    const groepSel = document.getElementById("fGroep");
    if (groepSel) groepSel.addEventListener("change", () => { huidigeGroep = groepSel.value; tekenLijst(); });
    document.querySelectorAll(".del-spec").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.key;
        confirmModal(`Specialisatie "${escapeHtml(specialisatieNaam(key))}" verwijderen? Ze wordt ook bij leden die ze al hebben (of als kandidaat) verwijderd, en verdwijnt als keuze voor de toekomst.`, () => {
          verwijderSpecialisatie(huidigeGroep, key);
          tekenLijst();
        }, "Verwijderen");
      });
    });
    document.querySelectorAll(".hernoem-spec").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.key;
        const huidigeNaam = specialisatieNaam(key);
        openModal(`
          <div class="modal-head"><h2>Specialisatie hernoemen</h2><button class="modal-close" id="mClose2">&times;</button></div>
          <div class="field"><label>Naam</label><input id="fHernoemSpec" value="${escapeHtml(huidigeNaam)}"></div>
          <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveHernoemSpec">Opslaan</button></div>
        `);
        document.getElementById("mClose2").addEventListener("click", () => tekenLijst());
        document.getElementById("saveHernoemSpec").addEventListener("click", () => {
          const resultaat = hernoemSpecialisatie(huidigeGroep, key, document.getElementById("fHernoemSpec").value);
          if (!resultaat.ok){
            alert(resultaat.fout);
            return;
          }
          tekenLijst();
        });
      });
    });
    document.getElementById("addSpecBtn").addEventListener("click", () => {
      const input = document.getElementById("fNieuweSpec");
      const resultaat = voegNieuweSpecialisatieToe(huidigeGroep, input.value);
      if (!resultaat.ok){
        alert(resultaat.fout);
        return;
      }
      tekenLijst();
    });
  }
  tekenLijst();
}
// Rang van een Recherche-rol, laag naar hoog &mdash; gebruikt om "minstens rol X" te bepalen (bv.
// voor de zichtbaarheid van een opleidingsrubriek hieronder).
const RECHERCHE_ROL_RANG = { opleiding: 0, lid: 1, hoofdrechercheur: 2, leiding: 3 };
// De vaste opleidingsrubrieken van de Recherche. Elke rubriek doorloopt dezelfde flow: Leiding
// kent eerst een kandidaatstatus toe (los van de effectieve rol/specialisatie), wat toegang geeft
// tot de opleidingspagina (examen + nadien handleiding/resultaten); pas na een geslaagd examen én
// praktijkevaluatie kent Leiding de echte rol/specialisatie toe. Voor "basis" is de kandidaatstatus
// gewoon de bestaande rol "opleiding" (de standaardrol bij toetreding tot de Recherche); voor de
// specialisaties (obn/csi/go) is dat het aparte kandidaatSpecialisaties-veld hieronder.
// Houdt bij voor welke examenpogingen de eenmalige "resultaten beschikbaar"-banner al getoond is
// TIJDENS DEZE BROWSERSESSIE. Nodig omdat het markeren van kandidaatGezien (DB.save) een Firestore-
// rondje triggert dat enkele ms later een automatische re-render veroorzaakt (zie onSnapshot); zonder
// deze lokale set zou de banner daardoor meteen weer verdwijnen voor de kandidaat ze kon lezen. Bij
// een volgend bezoek (nieuwe paginalaad) beslist enkel het opgeslagen kandidaatGezien-veld nog.
const resultatenBannerGetoond = new Set();
// Zelfde mechanisme, maar voor de "uitslag praktijkevaluatie beschikbaar"-banner (zie
// renderRechercheOpleidingenBlok, praktijk-subtab en het Resultaten-blokje) &mdash; sleutel is
// `${memberId}_${rubriekKey}_${datum}` zodat een latere herkansing met een nieuwe datum opnieuw een
// eigen banner krijgt.
const praktijkBannerGetoond = new Set();
// Open/dicht-status van het meldingendropdown-belletje (zie renderMeldingenBel) — bewust puur
// lokale UI-state (geen view.*-veld), want dit moet niet overleven bij een echte navigatie en
// hoeft niet in een deep-link/URL te zitten.
let meldingenOpen = false;
// Eenmalige document-click-listener die het dropdown sluit bij een klik erbuiten; bijgehouden zodat
// hij telkens netjes opgeruimd kan worden i.p.v. zich op te stapelen bij elke open/dicht-cyclus.
let meldingenSluiter = null;
function sluitMeldingenDropdown(){
  if (meldingenSluiter){
    document.removeEventListener("click", meldingenSluiter);
    meldingenSluiter = null;
  }
}
// Zelfde idee als meldingenOpen/meldingenSluiter hierboven, maar dan voor het kleine menu dat
// opent bij een klik op de eigen naam rechtsboven ("Profiel aanpassen" / "Wachtwoord wijzigen").
let wieBenIkMenuOpen = false;
let wieBenIkMenuSluiter = null;
function sluitWieBenIkMenu(){
  if (wieBenIkMenuSluiter){
    document.removeEventListener("click", wieBenIkMenuSluiter);
    wieBenIkMenuSluiter = null;
  }
}
// Zelfde idee als meldingenOpen/meldingenSluiter hierboven, maar dan voor het "wie is online"-
// belletje in de navigatie (zie renderOnlineBel).
let onlineBelOpen = false;
let onlineBelSluiter = null;
function sluitOnlineBelDropdown(){
  if (onlineBelSluiter){
    document.removeEventListener("click", onlineBelSluiter);
    onlineBelSluiter = null;
  }
}
const RECHERCHE_OPLEIDING_RUBRIEKEN = [
  { key: "basis", titel: "Basisopleiding rechercheur", type: "basis" },
  { key: "obn", titel: "Opleiding OBN", type: "specialisatie", specialisatie: "OBN" },
  { key: "csi", titel: "Opleiding CSI", type: "specialisatie", specialisatie: "CSI" },
  { key: "go", titel: "Opleiding GO", type: "specialisatie", specialisatie: "GO" }
];
// Vaste rubriek met eventuele titel-override toegepast (zie data.vasteRubriekTitels/hernoemOpleiding)
// — RECHERCHE_OPLEIDING_RUBRIEKEN zelf blijft ongewijzigd in de broncode.
function vasteRubriekMetTitelOverride(rubriek){
  const override = (db.vasteRubriekTitels || {})[rubriek.key];
  return override ? { ...rubriek, titel: override } : rubriek;
}
// Generieke opzoeking van de opleidingsrubrieken voor één van de 3 opleiding-"groepen": "recherche"
// (LRD, met de vaste rubrieken erbij, min de verwijderde — zie verwijderOpleidingRubriek) en
// "tactisch"/"interventie" (AE, enkel zelf aangemaakte opleidingen — AE heeft geen vaste
// basis-/specialisatierubrieken). Gebruikt door elke functie die de rubrieken van een groep nodig
// heeft (tegellijst, meldingenbel, openstaande examens, opleidingshistoriek, ...), zodat een zelf
// aangemaakte opleiding, een verwijderde vaste rubriek of een hernoemde titel daar vanzelf in meeloopt.
function opleidingRubriekenVoorGroep(groep){
  const custom = (db.aangemaakteOpleidingen || []).filter(r => (r.groep || "recherche") === groep);
  if (groep !== "recherche") return custom;
  const vaste = RECHERCHE_OPLEIDING_RUBRIEKEN
    .filter(r => !(db.verwijderdeVasteRubrieken || []).includes(r.key))
    .map(vasteRubriekMetTitelOverride);
  return vaste.concat(custom);
}
// Alle LRD-opleidingsrubrieken — kortere naam voor opleidingRubriekenVoorGroep("recherche").
function alleLrdRubrieken(){
  return opleidingRubriekenVoorGroep("recherche");
}
// Welke "groep" hoort bij een rubriek-object: enkel zelf aangemaakte ("custom") opleidingen dragen
// een eigen groep-veld, de 4 vaste rubrieken horen per definitie bij "recherche".
function groepVanRubriek(rubriek){
  return rubriek.groep || "recherche";
}
// Welke eenheid (voor zichtbareLedenVanEenheid e.d.) hoort bij een opleiding-groep.
function eenheidVanGroep(groep){
  return groep === "recherche" ? "recherche" : "ae";
}
// Vindt, voor een lid/sessie, de toewijzing die bij een opleiding-groep hoort: voor "recherche" de
// (enige) Recherche-toewijzing; voor "tactisch"/"interventie" de AE-toewijzing van precies die
// afdeling (een lid kan immers in beide AE-afdelingen tegelijk zitten, zie toewijzingenVoorEenheid).
function toewijzingVoorGroep(persoon, groep){
  if (groep === "recherche") return toewijzingVoorEenheid(persoon, "recherche");
  return toewijzingenVoorEenheid(persoon, "ae").find(t => (t.afdeling || "tactisch") === groep) || null;
}
// Mag deze sessie opleidingen van deze groep beheren (kandidaten aanduiden, examens/praktijk
// beheren, toekennen, zelf opleidingen aanmaken/verwijderen/hernoemen)? Admin altijd; voor
// "recherche" enkel Recherche-leiding; voor de AE-groepen AE-leiding over beide afdelingen heen
// (net als bij beheerbareSpecialisatieGroepen: wie leiding is in één AE-afdeling, beheert de
// opleidingen van de hele AE, niet enkel de eigen afdeling).
function magOpleidingenBeherenGroep(session, groep){
  if (isAdmin(session)) return true;
  if (groep === "recherche") return toewijzingenVoorEenheid(session, "recherche").some(t => t.rol === "leiding");
  return toewijzingenVoorEenheid(session, "ae").some(t => t.rol === "leiding");
}
// Vaste specialisatie-rubriek (OBN/CSI/GO) verwijderen (Leiding-only, zie magOpleidingenBeheren) —
// zelfde gedrag als verwijderCustomOpleiding: de rubriek verdwijnt uit elke lijst
// (opleidingRubriekenVoorGroep filtert op db.verwijderdeVasteRubrieken), kandidaten/resultaten die
// eraan hingen blijven onschadelijk achter in de opleidingshistoriek van de betrokken leden. In
// tegenstelling tot het vroegere "archiveren" is dit niet meer terug te draaien.
function verwijderVasteRubriek(rubriek){
  confirmModal(`Opleiding "${escapeHtml(rubriek.titel)}" verwijderen? Dit verwijdert enkel de opleiding zelf (kandidaten/resultaten die eraan hingen blijven in de opleidingshistoriek van de betrokken leden staan). Dit kan niet ongedaan gemaakt worden.`, () => {
    if (!Array.isArray(db.verwijderdeVasteRubrieken)) db.verwijderdeVasteRubrieken = [];
    db.verwijderdeVasteRubrieken.push(rubriek.key);
    logActiviteit(getSession(), `Opleiding "${rubriek.titel}" verwijderd`);
    DB.save(db);
    go("opleidingen");
  }, "Verwijderen");
}
// Heeft deze rubriek een theoretisch examen (en dus ook een kandidaat-/examenfase)? Voor de 2 vaste
// types altijd waar; voor een zelf aangemaakte opleiding hangt dat af van de bij aanmaak aangevinkte
// sectie "Theoretisch examen" (zie openNieuweOpleidingForm).
function rubriekVereistTheorie(rubriek){
  if (rubriek.type === "custom") return !!(rubriek.secties && rubriek.secties.examen);
  return true;
}
// Heeft deze rubriek een aparte praktijkevaluatie-stap (los van een rechtstreekse toekenning zodra
// de theorie geslaagd is, zie renderKlaarVoorToekenningBasis)? Voor "specialisatie" altijd waar, voor
// "basis" nooit; voor "custom" hangt dat af van de aangevinkte sectie "Praktijkgedeelte".
function rubriekVereistPraktijk(rubriek){
  if (rubriek.type === "custom") return !!(rubriek.secties && rubriek.secties.praktijk);
  return rubriek.type === "specialisatie";
}
// Heeft deze rubriek een Handleiding-/Resultaten-tabblad? Voor de 2 vaste types altijd waar, voor
// "custom" hangt dat af van de bij aanmaak aangevinkte secties.
function rubriekHeeftHandleiding(rubriek){
  if (rubriek.type === "custom") return !!(rubriek.secties && rubriek.secties.handleiding);
  return true;
}
function rubriekHeeftResultaten(rubriek){
  if (rubriek.type === "custom") return !!(rubriek.secties && rubriek.secties.resultaten);
  return true;
}
// Rollen die via een zelf aangemaakte opleiding toegekend mogen worden, per groep — bewust beperkt
// tot de 2 "gewone" rollen (niet "Leiding", dat blijft iets voor Ledenbeheer zelf).
const CUSTOM_TOEKENNING_ROLLEN = { recherche: { lid: "Rechercheur", hoofdrechercheur: "Hoofdrechercheur" }, tactisch: { lid: "Operator", hoofdrechercheur: "Teamleider" }, interventie: { lid: "Operator", hoofdrechercheur: "Teamleider" } };
// Specialisaties om aan een toekenning te koppelen, per groep (Recherche-specialisaties resp. de
// AE-specialisaties van de juiste afdeling) — zie alleSpecialisaties/aeSpecialisatieOpties hierboven.
function specialisatiesVoorGroep(groep){
  return groep === "recherche" ? alleSpecialisaties() : aeSpecialisatieOpties(groep);
}
// Nieuwe, zelf aangemaakte opleiding toevoegen binnen een groep ("recherche"/"tactisch"/
// "interventie", Leiding-only voor die groep, zie magOpleidingenBeherenGroep): titel + welke van de
// 4 vaste onderdelen (examen/handleiding/resultaten/praktijk) van toepassing zijn, en optioneel een
// automatische toekenning (specialisatie of rol) zodra de opleiding wordt toegekend (zie
// kentRechercheRubriekToe). Secties en toekenning zijn nadien gewoon te wijzigen, zie
// bewerkCustomOpleiding.
function openNieuweOpleidingForm(groep){
  const specBeheerLabel = "Specialisaties beheren";
  openModal(`
    <div class="modal-head"><h2>Nieuwe opleiding</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Titel</label><input id="fTitel"></div>
    <div class="field">
      <label>Onderdelen</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fExamen" checked> Theoretisch examen (meerkeuzevragen, zelf in te vullen na aanmaken)</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fHandleiding" checked> Opleiding / Handleiding (naslagwerk)</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fResultaten" checked> Resultaten</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fPraktijk"> Praktijkgedeelte (aparte praktijkevaluatie vóór toekenning)</label>
    </div>
    <div class="field">
      <label>Kent dit bij voltooiing automatisch iets toe? (optioneel)</label>
      <select id="fToekenningType">
        <option value="">Geen &mdash; enkel registratie</option>
        <option value="specialisatie">Specialisatie</option>
        <option value="rol">Rol</option>
      </select>
    </div>
    <div class="field" id="toekenningWaardeWrap" style="display:none">
      <label id="toekenningWaardeLabel">Waarde</label>
      <select id="fToekenningWaarde"></select>
      <div class="hint" id="geenSpecHint" style="display:none">Nog geen specialisaties aangemaakt. Maak er eerst één aan via Ledenbeheer &rarr; "${specBeheerLabel}".</div>
    </div>
    <div class="hint" style="margin-bottom:12px">Alles hierboven is nadien nog aan te passen via "Opleiding bewerken".</div>
    <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveNieuweOpleiding">Aanmaken</button></div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  const typeSelect = document.getElementById("fToekenningType");
  const waardeWrap = document.getElementById("toekenningWaardeWrap");
  const waardeSelect = document.getElementById("fToekenningWaarde");
  const waardeLabel = document.getElementById("toekenningWaardeLabel");
  const geenSpecHint = document.getElementById("geenSpecHint");
  typeSelect.addEventListener("change", () => {
    geenSpecHint.style.display = "none";
    if (typeSelect.value === "specialisatie"){
      waardeWrap.style.display = "";
      waardeLabel.textContent = "Specialisatie";
      const opties = specialisatiesVoorGroep(groep);
      waardeSelect.innerHTML = opties.map(s => `<option value="${s.key}">${escapeHtml(s.naam)}</option>`).join("");
      waardeSelect.style.display = opties.length ? "" : "none";
      geenSpecHint.style.display = opties.length ? "none" : "";
    } else if (typeSelect.value === "rol"){
      waardeWrap.style.display = "";
      waardeLabel.textContent = "Rol";
      waardeSelect.style.display = "";
      waardeSelect.innerHTML = Object.entries(CUSTOM_TOEKENNING_ROLLEN[groep]).map(([val, label]) => `<option value="${val}">${label}</option>`).join("");
    } else {
      waardeWrap.style.display = "none";
      waardeSelect.innerHTML = "";
    }
  });
  document.getElementById("saveNieuweOpleiding").addEventListener("click", () => {
    const titel = document.getElementById("fTitel").value.trim();
    if (!titel){
      alert("Vul een titel in.");
      return;
    }
    const secties = {
      examen: document.getElementById("fExamen").checked,
      handleiding: document.getElementById("fHandleiding").checked,
      resultaten: document.getElementById("fResultaten").checked,
      praktijk: document.getElementById("fPraktijk").checked
    };
    const toekenningType = typeSelect.value;
    if (toekenningType === "specialisatie" && !specialisatiesVoorGroep(groep).length){
      alert(`Maak eerst een specialisatie aan via Ledenbeheer → "${specBeheerLabel}".`);
      return;
    }
    const toekenningWaarde = waardeSelect.value;
    const toekenning = toekenningType ? { type: toekenningType, waarde: toekenningWaarde } : null;
    if (!db.aangemaakteOpleidingen) db.aangemaakteOpleidingen = [];
    const key = "cust" + Date.now() + Math.floor(Math.random() * 1000);
    db.aangemaakteOpleidingen.push({ key, titel, type: "custom", groep, secties, toekenning });
    logActiviteit(getSession(), `Opleiding "${titel}" aangemaakt`);
    closeModal();
    DB.save(db);
    render();
  });
}
// Zelf aangemaakte opleiding verwijderen (Leiding-only) &mdash; verwijdert enkel de rubriek zelf
// (examenvragen/handleiding/opleidingsgegevens van leden blijven, net als bij een vaste rubriek na
// een opkuis-verwijdering, onschadelijk achter onder dezelfde, dan niet meer gebruikte key).
function verwijderCustomOpleiding(rubriek){
  confirmModal(`Opleiding "${escapeHtml(rubriek.titel)}" verwijderen? Dit verwijdert enkel de opleiding zelf (kandidaten/resultaten die eraan hingen blijven in de opleidingshistoriek van de betrokken leden staan). Dit kan niet ongedaan gemaakt worden.`, () => {
    db.aangemaakteOpleidingen = (db.aangemaakteOpleidingen || []).filter(r => r.key !== rubriek.key);
    logActiviteit(getSession(), `Opleiding "${rubriek.titel}" verwijderd`);
    DB.save(db);
    go("opleidingen");
  }, "Verwijderen");
}
// Zelf aangemaakte opleiding bewerken (Leiding-only) — titel, onderdelen (secties) én toekenning
// zijn gewoon te wijzigen, met 2 duidelijke kanttekeningen (zie ook de hint in de modal): een sectie
// uitvinken verbergt enkel het tabblad, reeds ingevulde examenvragen/handleiding/resultaten/
// praktijkgegevens van leden blijven gewoon bestaan en komen terug tevoorschijn zodra de sectie
// later opnieuw aangevinkt wordt (zelfde "onschadelijk laten staan"-aanpak als bij verwijderen); en
// een gewijzigde toekenning geldt enkel vanaf nu — wie de opleiding al eerder kreeg toegekend,
// behoudt gewoon wat toen effectief is toegekend (die registratie wordt nadien niet herschreven).
function bewerkCustomOpleiding(rubriek){
  const specBeheerLabel = "Specialisaties beheren";
  const groep = groepVanRubriek(rubriek);
  openModal(`
    <div class="modal-head"><h2>Opleiding bewerken</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Titel</label><input id="fTitel" value="${escapeHtml(rubriek.titel)}"></div>
    <div class="field">
      <label>Onderdelen</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fExamen" ${rubriek.secties.examen ? "checked" : ""}> Theoretisch examen (meerkeuzevragen)</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fHandleiding" ${rubriek.secties.handleiding ? "checked" : ""}> Opleiding / Handleiding (naslagwerk)</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fResultaten" ${rubriek.secties.resultaten ? "checked" : ""}> Resultaten</label>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fPraktijk" ${rubriek.secties.praktijk ? "checked" : ""}> Praktijkgedeelte (aparte praktijkevaluatie vóór toekenning)</label>
    </div>
    <div class="field">
      <label>Kent dit bij voltooiing automatisch iets toe? (optioneel)</label>
      <select id="fToekenningType">
        <option value="">Geen &mdash; enkel registratie</option>
        <option value="specialisatie">Specialisatie</option>
        <option value="rol">Rol</option>
      </select>
    </div>
    <div class="field" id="toekenningWaardeWrap" style="display:none">
      <label id="toekenningWaardeLabel">Waarde</label>
      <select id="fToekenningWaarde"></select>
      <div class="hint" id="geenSpecHint" style="display:none">Nog geen specialisaties aangemaakt. Maak er eerst één aan via Ledenbeheer &rarr; "${specBeheerLabel}".</div>
    </div>
    <div class="hint" style="margin-bottom:12px">Een sectie uitvinken verbergt enkel het tabblad; reeds ingevulde gegevens blijven bewaard en komen terug zodra ze opnieuw aangevinkt wordt. Een gewijzigde toekenning geldt enkel voor wie de opleiding vanaf nu nog behaalt.</div>
    <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveOpleidingBewerken">Opslaan</button></div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  const typeSelect = document.getElementById("fToekenningType");
  const waardeWrap = document.getElementById("toekenningWaardeWrap");
  const waardeSelect = document.getElementById("fToekenningWaarde");
  const waardeLabel = document.getElementById("toekenningWaardeLabel");
  const geenSpecHint = document.getElementById("geenSpecHint");
  function vulToekenningWaarde(){
    geenSpecHint.style.display = "none";
    if (typeSelect.value === "specialisatie"){
      waardeWrap.style.display = "";
      waardeLabel.textContent = "Specialisatie";
      const opties = specialisatiesVoorGroep(groep);
      waardeSelect.innerHTML = opties.map(s => `<option value="${s.key}">${escapeHtml(s.naam)}</option>`).join("");
      waardeSelect.style.display = opties.length ? "" : "none";
      geenSpecHint.style.display = opties.length ? "none" : "";
      if (rubriek.toekenning && rubriek.toekenning.type === "specialisatie") waardeSelect.value = rubriek.toekenning.waarde;
    } else if (typeSelect.value === "rol"){
      waardeWrap.style.display = "";
      waardeLabel.textContent = "Rol";
      waardeSelect.style.display = "";
      waardeSelect.innerHTML = Object.entries(CUSTOM_TOEKENNING_ROLLEN[groep]).map(([val, label]) => `<option value="${val}">${label}</option>`).join("");
      if (rubriek.toekenning && rubriek.toekenning.type === "rol") waardeSelect.value = rubriek.toekenning.waarde;
    } else {
      waardeWrap.style.display = "none";
      waardeSelect.innerHTML = "";
    }
  }
  typeSelect.value = rubriek.toekenning ? rubriek.toekenning.type : "";
  vulToekenningWaarde();
  typeSelect.addEventListener("change", vulToekenningWaarde);
  document.getElementById("saveOpleidingBewerken").addEventListener("click", () => {
    const titel = document.getElementById("fTitel").value.trim();
    if (!titel){
      alert("Vul een titel in.");
      return;
    }
    const secties = {
      examen: document.getElementById("fExamen").checked,
      handleiding: document.getElementById("fHandleiding").checked,
      resultaten: document.getElementById("fResultaten").checked,
      praktijk: document.getElementById("fPraktijk").checked
    };
    const toekenningType = typeSelect.value;
    if (toekenningType === "specialisatie" && !specialisatiesVoorGroep(groep).length){
      alert(`Maak eerst een specialisatie aan via Ledenbeheer → "${specBeheerLabel}".`);
      return;
    }
    const toekenningWaarde = waardeSelect.value;
    const toekenning = toekenningType ? { type: toekenningType, waarde: toekenningWaarde } : null;
    const r = (db.aangemaakteOpleidingen || []).find(x => x.key === rubriek.key);
    if (!r){
      closeModal();
      return;
    }
    const vorigeTitel = r.titel;
    r.titel = titel;
    r.secties = secties;
    r.toekenning = toekenning;
    logActiviteit(getSession(), `Opleiding "${vorigeTitel}" bewerkt`);
    closeModal();
    DB.save(db);
    go("opleidingen", { opleidingRubriek: rubriek.key });
  });
}
// Vaste "basis"-rubriek hernoemen (Leiding-only) — wijzigt enkel de titel, als override in
// data.vasteRubriekTitels (zie vasteRubriekMetTitelOverride), aangezien RECHERCHE_OPLEIDING_RUBRIEKEN
// zelf vast in de broncode staat. Een zelf aangemaakte ("custom") opleiding heeft intussen haar eigen,
// uitgebreidere "Opleiding bewerken" (zie bewerkCustomOpleiding) die ook titel, secties en toekenning
// samen laat wijzigen.
function hernoemOpleiding(rubriek){
  openModal(`
    <div class="modal-head"><h2>Opleiding hernoemen</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Titel</label><input id="fHernoemTitel" value="${escapeHtml(rubriek.titel)}"></div>
    <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveHernoemTitel">Opslaan</button></div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  document.getElementById("saveHernoemTitel").addEventListener("click", () => {
    const nieuweTitel = document.getElementById("fHernoemTitel").value.trim();
    if (!nieuweTitel){
      alert("Vul een titel in.");
      return;
    }
    const vorigeTitel = rubriek.titel;
    if (!db.vasteRubriekTitels || typeof db.vasteRubriekTitels !== "object") db.vasteRubriekTitels = {};
    db.vasteRubriekTitels[rubriek.key] = nieuweTitel;
    logActiviteit(getSession(), `Opleiding "${vorigeTitel}" hernoemd naar "${nieuweTitel}"`);
    closeModal();
    DB.save(db);
    go("opleidingen", { opleidingRubriek: rubriek.key });
  });
}
// Mag deze sessie de rubriek-pagina openen? Basis staat open zodra het lid de basisopleiding al
// behaald heeft (naslagwerk, rol minstens Rechercheur) of er expliciet kandidaat voor aangeduid is
// door Leiding (zie kandidaatBasis/renderKandidatenBeheer) &mdash; dus niet langer automatisch enkel
// op basis van de rol "Rechercheur in opleiding". Een specialisatie-rubriek staat open zodra het
// lid er kandidaat voor is, of de specialisatie al effectief behaald heeft (naslagwerk).
function magRechercheRubriekZien(session, rubriek){
  if (isAdmin(session)) return true;
  const groep = groepVanRubriek(rubriek);
  // Leiding van deze groep (magOpleidingenBeherenGroep) moet elke rubriek kunnen openen om te
  // beheren (examens valideren, praktijk invullen, toekennen, ...), ook een opleiding/specialisatie
  // die ze zelf niet hebben/nastreven — en bij AE los van in welke eigen afdeling ze zelf zitten.
  if (magOpleidingenBeherenGroep(session, groep)) return true;
  const t = toewijzingVoorGroep(session, groep);
  if (!t) return false;
  if (rubriek.type === "basis") return !(t.rol === "opleiding" && !t.kandidaatBasis);
  if (rubriek.type === "specialisatie") return (t.specialisaties || []).includes(rubriek.specialisatie) || (t.kandidaatSpecialisaties || []).includes(rubriek.specialisatie);
  if (rubriek.type === "custom") return rechercheRubriekIsBehaald(session, rubriek) || (t.kandidaatCustom || []).includes(rubriek.key);
  return false;
}
// Is deze sessie op dit moment kandidaat voor de rubriek (bezig, nog niet behaald)?
function rechercheRubriekIsKandidaat(session, rubriek){
  const t = toewijzingVoorGroep(session, groepVanRubriek(rubriek));
  if (!t) return false;
  // Net als bij een specialisatie (hieronder) volstaat de rol "Rechercheur in opleiding" op zich
  // niet meer &mdash; Leiding moet de kandidaat ook hier eerst aanvinken in het kandidatenbeheer
  // (zie renderKandidatenBeheer) voor de basisopleidingspagina effectief toegankelijk wordt.
  if (rubriek.type === "basis") return t.rol === "opleiding" && !!t.kandidaatBasis;
  if (rubriek.type === "specialisatie") return !(t.specialisaties || []).includes(rubriek.specialisatie) && (t.kandidaatSpecialisaties || []).includes(rubriek.specialisatie);
  if (rubriek.type === "custom") return !rechercheRubriekIsBehaald(session, rubriek) && (t.kandidaatCustom || []).includes(rubriek.key);
  return false;
}
// Heeft deze sessie de rubriek al effectief behaald (rol minstens Rechercheur, resp. de
// specialisatie effectief toegekend)?
function rechercheRubriekIsBehaald(session, rubriek){
  const t = toewijzingVoorGroep(session, groepVanRubriek(rubriek));
  if (!t) return false;
  if (rubriek.type === "basis") return (RECHERCHE_ROL_RANG[t.rol] ?? 0) >= RECHERCHE_ROL_RANG.lid;
  if (rubriek.type === "specialisatie") return (t.specialisaties || []).includes(rubriek.specialisatie);
  if (rubriek.type === "custom"){
    const liveM = db.members.find(x => x.id === session.id);
    return !!(liveM && opleidingRecord(liveM, rubriek.key).toegekendOp);
  }
  return false;
}
// Opleidingsrecord van een lid voor één rubriek (pogingen/praktijk/toekenning) &mdash; leesversie
// (geeft een leeg standaardrecord terug zonder iets aan te maken) en schrijfversie (maakt de
// nodige structuur aan op het live lid, voor wie effectief iets gaat registreren).
function opleidingRecord(m, rubriekKey){
  return (m && m.opleidingen && m.opleidingen[rubriekKey]) || { pogingen: [], praktijk: { status: null, datum: "", evaluator: "" }, toegekendOp: null, toegekendDoor: null };
}
function ensureOpleidingRecord(m, rubriekKey){
  if (!m.opleidingen) m.opleidingen = {};
  if (!m.opleidingen[rubriekKey]) m.opleidingen[rubriekKey] = { pogingen: [], praktijk: { status: null, datum: "", evaluator: "" }, toegekendOp: null, toegekendDoor: null };
  return m.opleidingen[rubriekKey];
}
// Fase van deze sessie binnen een rubriek, bepaalt welke van de 3 onderdelen (Examen/Handleiding/
// Resultaten) toegankelijk zijn op de detailpagina. De admin zonder eigen Recherche-toewijzing
// wordt behandeld als "behaald" (ziet alles), net als overal elders in de app. Naast "behaald",
// "kandidaat" en "geen-toegang" (fase 1) zijn er drie tussenfases, telkens na het indienen van een
// theoretisch examen: "wacht-op-verwerking" (Leiding moet nog bevestigen), "niet-geslaagd-wacht-
// herkansing" (Leiding heeft een herkansingsdatum ingesteld die nog niet bereikt is) en
// "theorie-geslaagd" (theorie behaald, wacht op praktijkevaluatie &mdash; zie fase 4).
function rechercheOpleidingFase(session, rubriek){
  if (isAdmin(session) && !toewijzingVoorGroep(session, groepVanRubriek(rubriek))) return "behaald";
  if (rechercheRubriekIsBehaald(session, rubriek)) return "behaald";
  if (!rechercheRubriekIsKandidaat(session, rubriek)) return "geen-toegang";
  const liveM = db.members.find(x => x.id === session.id);
  const rec = opleidingRecord(liveM, rubriek.key);
  const laatste = rec.pogingen.length ? rec.pogingen[rec.pogingen.length - 1] : null;
  if (!laatste) return "kandidaat";
  if (!laatste.gecontroleerdOp) return "wacht-op-verwerking";
  if (!laatste.geslaagd){
    if (laatste.herkansingVanaf && dateSortKey(nuAlsDatum()) < dateSortKey(laatste.herkansingVanaf)) return "niet-geslaagd-wacht-herkansing";
    return "kandidaat";
  }
  return "theorie-geslaagd";
}
// Is de Resultaten-tab voor deze sessie/rubriek op dit moment effectief toegankelijk (zelfde
// voorwaarde als resultatenKlaar in renderRechercheOpleidingenBlok)? Apart gezet zodat de
// meldingenbel (zie openstaandeMeldingen, punt 3) nooit doorverwijst naar een "resultaat
// beschikbaar" dat ondertussen weer op slot zit &mdash; dat gebeurt bijvoorbeeld zodra de
// herkansingsdatum van een niet-geslaagd examen bereikt is: de fase valt dan terug op "kandidaat"
// (terug een nieuwe poging wagen is dan het enige relevante), en Resultaten sluit bewust weer af.
function rechercheResultatenToegankelijk(session, rubriek){
  const fase = rechercheOpleidingFase(session, rubriek);
  return fase === "behaald" || fase === "theorie-geslaagd" || fase === "niet-geslaagd-wacht-herkansing";
}
// Alle "openstaande taken" voor de ingelogde sessie, gebundeld per rubriek/categorie, voor het
// meldingenbelletje in de hoofdnavigatie (zie renderMeldingenBel). Dit is bewust een aparte,
// sessie-brede verzameling i.p.v. enkel de bestaande telbadges (die zitten elk vast op één
// tabblad/rubriek) zodat iedereen in één oogopslag ziet wat er op hen wacht, zonder eerst elke
// rubriek of elk dossier apart te moeten openen. Dekt momenteel opleidingen (1-3) en toegewezen
// dossieracties (4, zie renderActiesCard) — nieuwe categorieën kunnen hier later gewoon bijkomen.
function openstaandeMeldingen(session){
  if (!session) return [];
  const items = [];
  // Opleiding-"groepen" die deze sessie mag beheren (Recherche/LRD en/of de 2 AE-afdelingen, zie
  // magOpleidingenBeherenGroep) — punten 1 en 2 hieronder lopen over elk daarvan.
  const beheerGroepen = ["recherche", "tactisch", "interventie"].filter(g => magOpleidingenBeherenGroep(session, g));
  if (beheerGroepen.length){
    // 1) Examens te controleren, per rubriek gegroepeerd (zie openstaandeExamenControles).
    const perRubriek = {};
    openstaandeExamenControles(session).forEach(o => {
      perRubriek[o.rubriek.key] = (perRubriek[o.rubriek.key] || 0) + 1;
    });
    beheerGroepen.forEach(groep => {
      opleidingRubriekenVoorGroep(groep).forEach(r => {
        const n = perRubriek[r.key] || 0;
        if (n) items.push({
          titel: `${r.titel}: examen${n > 1 ? "s" : ""} te controleren`,
          aantal: n,
          ga: () => go("opleidingen", { opleidingRubriek: r.key, opleidingSubtab: "examen" })
        });
      });
      // 2) Praktijkevaluatie (specialisaties) / rechtstreekse toekenning (basisopleiding): kandidaten
      // die de theorie al gehaald hebben en nog wachten op een actie van Leiding (zie
      // praktijkActieNodigVoorRubriek) &mdash; een kandidaat waarvan de praktijkevaluatie al "lopende" is,
      // wordt al opgevolgd en hoeft niet voortdurend in de meldingenbel te blijven staan. De subtab-
      // telbadge zelf (zie renderOpleidingenBlokVoorGroep) blijft wel het volledige aantal tonen.
      opleidingRubriekenVoorGroep(groep).forEach(r => {
        const n = praktijkActieNodigVoorRubriek(r).length;
        if (n){
          const vereistPraktijkHier = rubriekVereistPraktijk(r);
          items.push({
            titel: vereistPraktijkHier ? `${r.titel}: praktijkevaluatie` : `${r.titel}: klaar voor toekenning`,
            aantal: n,
            // Zonder praktijkgedeelte staat het "Klaar voor toekenning"-blok los van een specifiek
            // subtabblad (zie renderOpleidingenBlokVoorGroep) en volstaat het enkel de rubriek te
            // openen, zonder subtab te forceren (die hoeft dan niet eens te bestaan).
            ga: () => go("opleidingen", vereistPraktijkHier ? { opleidingRubriek: r.key, opleidingSubtab: "praktijk" } : { opleidingRubriek: r.key })
          });
        }
      });
    });
  }
  // 3) Eigen resultaat beschikbaar maar nog niet bekeken — zelfde voorwaarde als de banner op de
  // Resultaten-tab (zie kandidaatGezien), geldt voor iedereen die ooit kandidaat was, los van rol.
  // Loopt over elke groep waar deze sessie zelf een toewijzing in heeft (Recherche, en/of één of
  // beide AE-afdelingen bij een combi-lid).
  const liveM = db.members.find(x => x.id === session.id);
  if (liveM){
    const eigenGroepen = ["recherche", "tactisch", "interventie"].filter(g => !!toewijzingVoorGroep(liveM, g));
    eigenGroepen.forEach(groep => {
      opleidingRubriekenVoorGroep(groep).forEach(r => {
        const rec = opleidingRecord(liveM, r.key);
        const laatste = rec.pogingen.length ? rec.pogingen[rec.pogingen.length - 1] : null;
        if (laatste && laatste.gecontroleerdOp && !laatste.kandidaatGezien && rechercheResultatenToegankelijk(session, r)){
          items.push({
            titel: `${r.titel}: resultaat beschikbaar`,
            aantal: 1,
            ga: () => go("opleidingen", { opleidingRubriek: r.key, opleidingSubtab: "resultaten" })
          });
        }
        // Zelfde idee voor de uitslag van de praktijkevaluatie (geslaagd/niet geslaagd) &mdash; enkel voor
        // deze twee eindstatussen, want "lopende" heeft nog geen uitslag om te melden (zie ook
        // praktijkActieNodigVoorRubriek, dat om dezelfde reden "lopende" niet als actie beschouwt).
        if (rec.praktijk && (rec.praktijk.status === "geslaagd" || rec.praktijk.status === "niet-geslaagd") && !rec.praktijk.kandidaatGezien){
          items.push({
            titel: `${r.titel}: uitslag praktijkevaluatie beschikbaar`,
            aantal: 1,
            ga: () => go("opleidingen", { opleidingRubriek: r.key, opleidingSubtab: rechercheOpleidingFase(session, r) === "behaald" ? "resultaten" : "praktijk" })
          });
        }
      });
    });
  }
  // 4) Eigen toegewezen, nog niet voltooide acties binnen open dossiers (zie renderActiesCard) —
  // gegroepeerd per dossier, los van wie het dossier zelf aanmaakte: dit toont enkel wat AAN deze
  // sessie zelf toegewezen is (toegewezenId), niet alle openstaande acties van het dossier.
  const zichtbareEenheden = zichtbareEenhedenVoor(session);
  db.dossiers
    .filter(d => d.status === "open" && zichtbareEenheden.includes(d.eenheid || "recherche"))
    .forEach(d => {
      const nOpen = (d.acties || []).filter(a => !a.voltooid && a.toegewezenId === session.id).length;
      if (nOpen) items.push({
        titel: `${d.naam}: actie${nOpen > 1 ? "s" : ""} toegewezen`,
        aantal: nOpen,
        ga: () => go("dossiers", { dossierId: d.id, dossierTab: "overzicht" })
      });
    });
  // 5) Bijstandsaanvragen van de Recherche die de AE nog moet behandelen (accepteren/afwijzen) —
  // enkel voor wie daar ook effectief iets mee kan doen (AE-leiding/admin, zie
  // magBijstandsmeldingenBeslissen); zie ook renderNav, waar de teltekst op de "Meldingen"-tab zelf
  // bewust verdwijnt voor diezelfde doelgroep, om dit niet dubbel te laten staan.
  if (magBijstandsmeldingenBeslissen(session)){
    const nOpenMeldingen = openstaandeBijstandsmeldingen().length;
    if (nOpenMeldingen) items.push({
      titel: `Bijstandsaanvraag${nOpenMeldingen > 1 ? "en" : ""} AE: te behandelen`,
      aantal: nOpenMeldingen,
      ga: () => go("meldingen")
    });
  }
  return items;
}
// Alle nog niet verwerkte (ingediende, maar nog niet door Leiding bevestigde) examenpogingen,
// over alle rubrieken en Recherche-leden heen &mdash; gebruikt voor de telbadge in de hoofdnavigatie
// en kan later ook per rubriek gefilterd worden (zie renderOpenstaandeExamens).
function openstaandeExamenControles(session){
  const groepen = ["recherche", "tactisch", "interventie"].filter(g => magOpleidingenBeherenGroep(session, g));
  if (!groepen.length) return [];
  const result = [];
  groepen.forEach(groep => {
    zichtbareLedenVanEenheid(eenheidVanGroep(groep)).filter(m => toewijzingVoorGroep(m, groep)).forEach(m => {
      opleidingRubriekenVoorGroep(groep).forEach(r => {
        opleidingRecord(m, r.key).pogingen.forEach(p => { if (!p.gecontroleerdOp) result.push({ member: m, rubriek: r, poging: p }); });
      });
    });
  });
  return result;
}
// Vaste slaagdrempel voor elk theoretisch examen (zie opbouw-gesprek met Leiding): 60%.
const EXAMEN_SLAAGDREMPEL = 60;
// Instellingen per rubriek (tijdslimiet + optioneel aantal vragen per afname), door Leiding zelf aan
// te passen via de examenvragenbeheer-pagina; ontbrekende velden krijgen een redelijke
// standaardwaarde (20 minuten, aantalVragen null = "alle vragen uit de bank") zodat een onvolledig
// of nog nooit ingesteld record nooit tot een lege/ongeldige instelling leidt. aantalVragen null of
// groter dan de volledige bank betekent: gewoon alle vragen gebruiken (maar wel geschud, zie
// renderExamenAfleggen) &mdash; een kleiner getal trekt elke afname een nieuwe, willekeurige subset,
// zodat een herkansing niet noodzakelijk exact dezelfde vragen toont als de eerste poging.
function examenInstellingVoorRubriek(key){
  const ingesteld = db.examenInstellingen[key] || {};
  return {
    tijdslimietMinuten: ingesteld.tijdslimietMinuten || 20,
    aantalVragen: ingesteld.aantalVragen || null
  };
}
// Giscorrectie: een juist antwoord levert 1 punt op, een fout antwoord kost 1/(n-1) punt (met n het
// aantal opties van die vraag &mdash; bij de gangbare 4 opties dus -1/3), een blanco antwoord (geen
// keuze gemaakt, bv. door tijdsverloop) levert noch kost iets. Het percentage wordt niet onder 0%
// geklemd voor de leesbaarheid; slagen is percentage &ge; EXAMEN_SLAAGDREMPEL.
function berekenExamenScore(vragen){
  let score = 0;
  vragen.forEach(v => {
    if (v.gegevenIndex === null || v.gegevenIndex === undefined) return;
    if (v.gegevenIndex === v.juisteIndex) score += 1;
    else score -= 1 / Math.max(1, v.opties.length - 1);
  });
  const percentage = vragen.length ? Math.max(0, Math.round((score / vragen.length) * 100)) : 0;
  return { score, percentage, geslaagd: percentage >= EXAMEN_SLAAGDREMPEL };
}
function rolLabel(rol, eenheid){
  if (eenheid === "ae") return AE_ROL_LABEL[rol] || "Operator";
  return ROL_LABEL[rol] || "Rechercheur";
}
function rolChipClass(rol){ return ROL_CHIP_CLASS[rol] || "chip-muted-light"; }

// AE-integratie: een lid heeft sinds de toewijzingen-opsplitsing m.toewijzingen[] i.p.v. één vast
// eenheid/afdeling/rol/specialisaties/callsign (zie migrateDb) &mdash; zo kan één en dezelfde
// persoon tegelijk Recherche-lid én AE-lid zijn, of binnen de AE actief zijn in beide afdelingen,
// elk met een eigen rol/specialisaties/callsign. Onderstaande helpers lezen dat overal op dezelfde
// manier, i.p.v. dat elke plek zelf door m.toewijzingen filtert.
function toewijzingenVoorEenheid(m, eenheidKey){
  return (m.toewijzingen || []).filter(t => t.eenheid === eenheidKey);
}
// Eén toewijzing opzoeken voor een eenheid die geen afdelingsopsplitsing kent (Recherche); bij de
// AE kan dit er met opzet twee opleveren (zie hierboven), dus daar gebruik je toewijzingenVoorEenheid.
function toewijzingVoorEenheid(m, eenheidKey){
  return toewijzingenVoorEenheid(m, eenheidKey)[0] || null;
}
// Bij welke eenhe(i)d(en) hoort deze sessie (ingelogd lid), in een vaste volgorde (Recherche eerst)
// zodat weergave overal consistent blijft. Gebruikt voor "wat zie/kies ik standaard" i.p.v. de
// oude (niet meer bestaande) session.eenheid.
function eenhedenVan(session){
  if (!session) return [];
  const set = new Set((session.toewijzingen || []).map(t => t.eenheid));
  return ["recherche", "ae"].filter(e => set.has(e));
}
// Zelfde als eenhedenVan, maar enkel de eenhe(i)d(en) waar deze sessie zelf specifiek "leiding" is
// &mdash; niet elke eenheid waar ze toevallig een (lagere) toewijzing in heeft. Nodig om, bij het
// toevoegen van een nieuw lid of een nieuwe toewijzing, de juiste standaardeenheid te kiezen: een
// Recherche-rechercheur die ook AE-leiding is, mag enkel binnen de AE toevoegen, niet binnen de
// Recherche (waar ze zelf geen leiding is).
function eenhedenMetLeidingVan(session){
  if (!session) return [];
  const set = new Set((session.toewijzingen || []).filter(t => t.rol === "leiding").map(t => t.eenheid));
  return ["recherche", "ae"].filter(e => set.has(e));
}
// Mag deze sessie bijstandsaanvragen van de Recherche effectief beslissen (accepteren/afwijzen) —
// AE-leiding en admin, zie renderMeldingen. Ook gebruikt om te bepalen of het meldingenbelletje
// (renderMeldingenBel) deze telling toont: enkel voor wie er ook effectief iets mee kan doen.
function magBijstandsmeldingenBeslissen(session){
  return eenhedenMetLeidingVan(session).includes("ae") || isAdmin(session);
}
// Welke eenhe(i)d(en) deze sessie te zien krijgt in een per-eenheid opgesplitste weergave (Dossiers,
// Statistieken, Opleidingen, Ledenbeheer): de admin ziet altijd allebei, een gewoon lid ziet exact de
// eenhe(i)d(en) waar het zelf een toewijzing voor heeft (dus óók beide, bij een lid dat zowel
// Recherche als AE combineert).
function zichtbareEenhedenVoor(session){
  return isAdmin(session) ? ["recherche", "ae"] : eenhedenVan(session);
}
// Opleiding-"groepen" die deze sessie te zien krijgt op de opleidingenpagina: "recherche" (LRD) en/of
// "tactisch"/"interventie" (AE, per afdeling apart) — enkel de groep(en) waar het lid zelf een
// toewijzing in heeft (eventueel beide AE-afdelingen tegelijk, zie toewijzingenVoorEenheid); de admin
// ziet alle 3, los van een eigen toewijzing.
function zichtbareOpleidingGroepenVoor(session){
  if (isAdmin(session)) return ["recherche", "tactisch", "interventie"];
  // Ook zichtbaar voor wie de groep mag BEHEREN maar er zelf geen toewijzing in heeft (een AE-leiding
  // zit zelf maar in één afdeling, maar beheert via magOpleidingenBeherenGroep toch beide, net als bij
  // specialisaties-beheer) — anders zou die de opleidingen van de andere AE-afdeling nooit te zien
  // krijgen om te beheren.
  return ["recherche", "tactisch", "interventie"].filter(g => !!toewijzingVoorGroep(session, g) || magOpleidingenBeherenGroep(session, g));
}
// Heeft deze sessie, in minstens één van haar toewijzingen, een van de gegeven rollen? Voor
// rechten die niet per eenheid verschillen (Beheer-tab zien, agenda/taken beheren).
function heeftRol(session, rollen){
  return !!(session && (session.toewijzingen || []).some(t => rollen.includes(t.rol)));
}
// Naam van een lid met de callsign ervoor (bv. "COBRA-3 | Unemi"). Callsign is nu per toewijzing;
// zonder specifieke eenheid (de meeste plekken waar dit gebruikt wordt, zoals aanwezigheidslijsten,
// hebben geen eenheid-context bij de hand) nemen we gewoon de eerste toewijzing van het lid &mdash;
// voor de (zeldzame) leden met meerdere toewijzingen is dat een bewuste vereenvoudiging. Binnen één
// eenheid kan een AE-lid echter ook nog eens TWEE toewijzingen hebben (Tactisch &eacute;n
// Interventie, elk met een eigen callsign) &mdash; geef dan expliciet "afdeling" mee (zie
// aanwezigenFieldHtml/aanwezigenMetaHtml hieronder) om de juiste van de twee te kiezen i.p.v. gewoon
// de eerste.
function naamMetCallsign(m, eenheidKey, afdeling){
  const t = eenheidKey
    ? (afdeling ? toewijzingenVoorEenheid(m, eenheidKey).find(x => x.afdeling === afdeling) : toewijzingVoorEenheid(m, eenheidKey))
    : (m.toewijzingen || [])[0];
  const callsign = t ? t.callsign : "";
  return callsign ? `${callsign} | ${escapeHtml(m.naam)}` : m.naam;
}
// Een "aanwezige"-entry is normaal gewoon een lid-ID (number). Enkel voor een AE-lid dat in BEIDE
// afdelingen tegelijk actief is (zie hierboven), en waarvoor bij het aanvinken dus expliciet een
// afdeling gekozen werd, is het een samengestelde string "id:afdeling" (zie aanwezigenFieldHtml/
// wireAanwezigenPills). Deze twee helpers lezen dat overal op dezelfde manier uit.
function aanwezigeIdVan(entry){
  if (typeof entry === "string"){ const i = entry.indexOf(":"); return +entry.slice(0, i); }
  return entry;
}
function aanwezigeAfdelingVan(entry){
  if (typeof entry === "string"){ const i = entry.indexOf(":"); return entry.slice(i + 1); }
  return null;
}
// Vrije tekstsuggestie voor het roepnaam/callsign-veld &mdash; volgt de conventie die de AE-leiding
// doorgaf; blijft een vrij tekstveld (geen verplichte opmaak), dit is enkel een voorbeeld-hint.
function callsignPlaceholder(eenheid, afdeling, rol){
  if (eenheid !== "ae") return "Bv. COBRA-3";
  if (afdeling === "interventie"){
    if (rol === "leiding") return "Bv. FALCON-10 of FALCON-20";
    if (rol === "hoofdrechercheur") return "Bv. FALCON-30 of FALCON-40";
    return "Bv. FALCON-50, 60, 70, 80 of 90";
  }
  return "Bv. EAGLE-700 (vast roepnummer; hoogste nummer van de ploeg bij koppelrijden)";
}
const STATUS_CHIP_CLASS = { "Actief": "chip-status-open", "Inactief": "chip-inactief", "Verlof": "chip-open" };
function statusChipClass(status){ return STATUS_CHIP_CLASS[status] || "chip-status-open"; }
// Korte afdelingslabel voor op een aanwezige-pil (zie hieronder) &mdash; bewust compacter dan
// AE_AFDELING_LABEL (dat de callsign-prefix tussen haakjes toont, overbodig op een kleine pil).
const AE_AFDELING_KORT = { tactisch: "Tactisch", interventie: "Interventie" };
// Gedeeld "Aanwezigen"-veld voor documentformulieren: losstaand van de auteur/opsteller, want wie
// het document opstelt is niet noodzakelijk wie er effectief bij was. Slaat lid-ID's op (niet
// namen), zodat dit blijft kloppen ook als een lid later hernoemd wordt.
// AE-integratie: een dossier hoort bij precies één eenheid, dus de aanwezigen-picker mag enkel
// leden van DIE eenheid tonen &mdash; anders verschijnen er AE-leden tussen bij een LRD-document
// (of omgekeerd), wat geen zin heeft (zij waren daar niet "aanwezig" in dienstverband). Leden
// zonder toewijzing in die eenheid (zou niet mogen voorkomen, maar defensief) worden dus geweerd.
// Een AE-lid dat in BEIDE afdelingen tegelijk actief is (Tactisch én Interventie, elk met een eigen
// callsign) krijgt niet één pil maar twee &mdash; één per afdeling &mdash; zodat je bij het
// aanvinken expliciet kiest in welke hoedanigheid dat lid aanwezig was bij déze actie (zie
// naamMetCallsign/aanwezigeAfdelingVan hierboven en aanwezigenMetaHtml hieronder).
function aanwezigenFieldHtml(selectedEntries, eenheidKey){
  const sorted = zichtbareLeden()
    .filter(m => toewijzingenVoorEenheid(m, eenheidKey || "recherche").length > 0)
    .sort((a, b) => (a.volgorde ?? 0) - (b.volgorde ?? 0));
  const pills = sorted.map(m => {
    const toewijzingen = toewijzingenVoorEenheid(m, eenheidKey || "recherche");
    if (toewijzingen.length <= 1){
      const selected = selectedEntries.includes(m.id);
      return `<button type="button" class="aanwezige-pill${selected ? " is-selected" : ""}" data-id="${m.id}">${naamMetCallsign(m, eenheidKey)}</button>`;
    }
    return toewijzingen.map(t => {
      const entry = `${m.id}:${t.afdeling}`;
      const selected = selectedEntries.includes(entry);
      return `<button type="button" class="aanwezige-pill${selected ? " is-selected" : ""}" data-id="${m.id}" data-afdeling="${t.afdeling}">${naamMetCallsign(m, eenheidKey, t.afdeling)} <span style="font-size:10px;opacity:.75">(${AE_AFDELING_KORT[t.afdeling] || t.afdeling})</span></button>`;
    }).join("");
  }).join("");
  return `<div class="field"><label>Aanwezigen (optioneel)</label>
    <div class="aanwezige-picker">${pills}</div>
    <div class="hint" style="margin-top:6px">Klik een lid aan/uit &mdash; losstaand van wie het document opstelt.</div>
  </div>`;
}
// Klik-toggle voor de aanwezigen-pillen: rechtstreeks op de knop, zonder volledige her-render
// (anders dan de meeste andere velden in deze formulieren, die wel via render_() lopen). Een pil
// zonder data-afdeling (de normale situatie) slaat gewoon het lid-ID op; een pil MET data-afdeling
// (zie aanwezigenFieldHtml hierboven) slaat de samengestelde "id:afdeling"-string op.
function wireAanwezigenPills(modalBody, state){
  modalBody.querySelectorAll(".aanwezige-pill").forEach(btn => btn.addEventListener("click", () => {
    const id = +btn.dataset.id;
    const afdeling = btn.dataset.afdeling || null;
    const entry = afdeling ? `${id}:${afdeling}` : id;
    const i = state.aanwezigen.indexOf(entry);
    if (i === -1) state.aanwezigen.push(entry); else state.aanwezigen.splice(i, 1);
    btn.classList.toggle("is-selected");
  }));
}
// Toont "Aanwezigen" als eigen, volle-breedte blok met een tegel per lid (in plaats van één lange,
// kommagescheiden tekst) zodat het niet de pv-meta-rij (Opgesteld door / Datum / ...) verdrukt.
// Enkel getoond wanneer dit effectief ingevuld is; gedeeld tussen documentweergave en -export.
// eenheidKey: de eenheid van het dossier (zie aanwezigenFieldHtml hierboven, waar dit al wel
// correct doorgegeven werd) &mdash; zonder dit viel naamMetCallsign terug op de EERSTE toewijzing
// van het lid, dus bv. Extra (zowel Recherche als AE) kreeg zijn AE-callsign (EAGLE-910) te zien
// staan bij een LRD-document, in plaats van zijn Recherche-callsign (of geen, als die er niet is).
// Elke entry in doc.aanwezigen kan ook een "id:afdeling"-string zijn (zie aanwezigeIdVan/
// aanwezigeAfdelingVan hierboven) voor een AE-lid dat in beide afdelingen actief is &mdash; dan
// wordt de callsign van precies die gekozen afdeling getoond, niet zomaar de eerste.
function aanwezigenMetaHtml(doc, eenheidKey){
  if (!doc.aanwezigen || !doc.aanwezigen.length) return "";
  const chips = doc.aanwezigen.map(entry => {
    const id = aanwezigeIdVan(entry);
    const afdeling = aanwezigeAfdelingVan(entry);
    const m = db.members.find(x => x.id === id) || { naam: "?" };
    return `<span class="pv-aanwezigen-chip">${naamMetCallsign(m, eenheidKey, afdeling)}</span>`;
  }).join("");
  return `<div class="pv-aanwezigen"><div class="lbl">Aanwezigen</div><div class="pv-aanwezigen-chips">${chips}</div></div>`;
}
function memberLabel(id){
  const m = db.members.find(x => x.id === id);
  if (!m) return "?";
  return naamMetCallsign(m) + (m.discordId ? ` <span class="muted" style="font-size:11px">(Discord: ${escapeHtml(m.discordId)})</span>` : "");
}
function dossier(id){ return db.dossiers.find(d => d.id === id); }

/* ---------------- modal ---------------- */
// opts.geenWijzigingen: true voor een modal die enkel toont/leest (bv. een document bekijken) en
// dus geen eigen invoerveld heeft waarvan de inhoud verloren kan gaan &mdash; zie
// sluitModalMetBevestiging hieronder, die op basis hiervan de Esc-bevestiging overslaat. Standaard
// false (dus WEL de bevestiging tonen), want verreweg de meeste modals zijn formulieren.
function openModal(innerHtml, wide, opts){
  const root = document.getElementById("modal-root");
  root.innerHTML = "";
  root.dataset.geenWijzigingen = (opts && opts.geenWijzigingen) ? "1" : "";
  // Bewust GEEN klik-naast-het-kader-sluit-de-modal meer: bij een formulier (bv. een document
  // opmaken) zorgde dat ervoor dat één verkeerde klik alle nog niet-opgeslagen invoer deed
  // verliezen. Sluiten kan voortaan enkel bewust: via het kruisje (modal-close) of een
  // Annuleren/Opslaan-knop, die elke modal/formulier al heeft.
  const backdrop = el(`<div class="modal-backdrop"><div class="modal ${wide ? "wide" : ""}">${innerHtml}</div></div>`);
  root.appendChild(backdrop);
}
function closeModal(){
  const root = document.getElementById("modal-root");
  root.innerHTML = "";
  root.dataset.geenWijzigingen = "";
}
// Toont een klein, los popupje bovenop een eventueel al openstaand formulier (bv. de
// standaardtekst van de rechten bij een verhoor), zonder dat openstaande modal/formulier
// (met zijn nog niet-opgeslagen invoer) daarbij verloren gaat: dit hangt, anders dan
// openModal(), een EXTRA laag toe aan de pagina in plaats van modal-root leeg te maken.
function openInfoPopup(titel, bodyHtml){
  const overlay = el(`<div class="modal-backdrop" style="z-index:200">
    <div class="modal">
      <div class="modal-head"><h2>${titel}</h2><button class="modal-close" id="infoPopupClose">&times;</button></div>
      <div style="font-size:13px;line-height:1.7">${bodyHtml}</div>
    </div>
  </div>`);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  overlay.querySelector("#infoPopupClose").addEventListener("click", () => overlay.remove());
  document.body.appendChild(overlay);
}
// Esc sluit de openstaande modal &mdash; maar, net als bij de klik-naast-het-kader hierboven, niet
// zomaar meteen: bij een formulier zou dat anders alsnog alle nog niet-opgeslagen invoer in één
// toetsaanslag laten verdwijnen. Daarom eerst een bevestiging, als EXTRA laag bovenop de pagina
// (zelfde aanpak als openInfoPopup) in plaats van via openModal/confirmModal, want die maken
// modal-root leeg en zouden het onderliggende formulier dus al vernietigen nog vóór er bevestigd
// is. Een confirmModal zelf (het kleine "Bevestigen"-venstertje) heeft geen invoer om te verliezen,
// dus daar laat Esc gewoon de Annuleren-knop werken, zonder nog een extra bevestiging erbovenop.
function sluitModalMetBevestiging(){
  const root = document.getElementById("modal-root");
  if (!root || !root.hasChildNodes()) return;
  const annulerenBtn = document.getElementById("cancelConfirmBtn");
  if (annulerenBtn && document.getElementById("doConfirmBtn")){ annulerenBtn.click(); return; }
  if (document.querySelector(".modal-backdrop[style*='z-index:200']")) return; // infopopup vangt Esc hieronder zelf al af
  // Pure "bekijk"-modal (zie openModal/opts.geenWijzigingen) zonder eigen invoerveld: niets om te
  // verliezen, dus meteen sluiten zonder bevestiging (bv. een document gewoon openen om te lezen).
  if (root.dataset.geenWijzigingen === "1"){ closeModal(); return; }
  const overlay = el(`<div class="modal-backdrop" style="z-index:200">
    <div class="modal">
      <div class="modal-head"><h2>Venster sluiten?</h2><button class="modal-close" id="escSluitClose">&times;</button></div>
      <div style="font-size:13px;line-height:1.6;margin-bottom:20px">Nog niet-opgeslagen wijzigingen gaan hierbij verloren.</div>
      <div style="display:flex;gap:10px">
        <button class="btn btn-danger" id="escAnnuleren">Annuleren</button>
        <button class="btn btn-green" id="escSluiten">Sluiten</button>
      </div>
    </div>
  </div>`);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  overlay.querySelector("#escSluitClose").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#escAnnuleren").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#escSluiten").addEventListener("click", () => { overlay.remove(); closeModal(); });
  document.body.appendChild(overlay);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const infoPopup = document.querySelector(".modal-backdrop[style*='z-index:200']");
  if (infoPopup){ infoPopup.remove(); return; }
  sluitModalMetBevestiging();
});
// Korte, in eigen woorden samengevatte herinnering aan de rechten die een verdachte/ondervraagde
// voorafgaand aan een verhoor moet krijgen (gebaseerd op art. 47bis Wetboek van Strafvordering,
// de Belgische "Salduz"-regeling) &mdash; een geheugensteun, geen letterlijke wettekst.
const RECHTEN_STANDAARDTEKST = `
  <p style="margin-top:0">Voor het eerste verhoor moet de ondervraagde gewezen worden op onder meer volgende rechten:</p>
  <ul style="margin:0 0 14px 20px; padding:0">
    <li style="margin-bottom:6px">Vrije keuze: een verklaring afleggen, op vragen antwoorden, of zwijgen.</li>
    <li style="margin-bottom:6px">Niet verplicht worden zichzelf te beschuldigen.</li>
    <li style="margin-bottom:6px">Alles wat gezegd wordt, kan als bewijs gebruikt worden.</li>
    <li style="margin-bottom:6px">Recht op bijstand van een advocaat.</li>
    <li style="margin-bottom:6px">Recht op een tolk/vertaling als de proceduretaal niet begrepen of gesproken wordt.</li>
    <li style="margin-bottom:6px">Recht om op het einde van het verhoor kosteloos een kopie van de verklaring te vragen.</li>
    <li>Bij vrijheidsberoving: recht om iemand te laten verwittigen en recht op bijstand van een arts.</li>
  </ul>
  <div class="hint">Dit is een samenvatting als geheugensteun, geen letterlijke wettekst &mdash; raadpleeg bij twijfel art. 47bis Wetboek van Strafvordering.</div>
`;

// Vervangt window.confirm(): die wordt geblokkeerd in de sandboxed iframe waarin dit
// artifact draait (daar verschijnt nooit een popup en geeft confirm() altijd "false" terug,
// waardoor verwijderen leek te "niet werken"). Dit is een eigen, gestylede bevestigingsmodal.
function confirmModal(message, onConfirm, confirmLabel, variant){
  const positief = variant === "positief";
  openModal(`
    <div class="modal-head"><h2>Bevestigen</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div style="font-size:13px;line-height:1.6;margin-bottom:20px">${message}</div>
    <div style="display:flex;gap:10px">
      <button class="btn ${positief ? "btn-danger" : "btn-ghost"}" id="cancelConfirmBtn">Annuleren</button>
      <button class="btn ${positief ? "btn-green" : "btn-danger"}" id="doConfirmBtn">${confirmLabel || "Verwijderen"}</button>
    </div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  document.getElementById("cancelConfirmBtn").addEventListener("click", closeModal);
  document.getElementById("doConfirmBtn").addEventListener("click", () => {
    closeModal();
    onConfirm();
  });
}

/* ============================================================
   RENDER: navigatie
   ============================================================ */
// Meldingenbelletje in de hoofdnavigatie: toont het totaal van openstaandeMeldingen() als
// telbadge, en een klik opent een dropdown met elke categorie apart (aantal + rechtstreekse
// doorklik naar de juiste rubriek/subtab/dossier via go()). Dit is bewust de ENE centrale plek
// voor "waar moet ik nog iets doen" — de overeenkomstige telbadges die vroeger los op "Opleidingen"
// en "Meldingen" zelf stonden, zijn er intussen uitgehaald (zie renderNav/magBijstandsmeldingenBeslissen)
// om niets dubbel te laten staan. De contextuele badges verderop in elke pagina zelf (bv. "X te
// controleren" op een opleidingsrubriek-tegel, of "X openstaande acties" op een dossierkaart)
// blijven wel staan: dat zijn geen aparte meldingen, maar info die je al ziet terwijl je toch al
// in dat onderdeel aan het kijken bent.
const MELDINGENBEL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="19" height="19" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;
function renderMeldingenBel(session){
  sluitMeldingenDropdown();
  const items = openstaandeMeldingen(session);
  const totaal = items.reduce((som, i) => som + i.aantal, 0);
  const wrap = el(`
    <div class="meldingenBel-wrap">
      <button class="meldingenBel-btn ${totaal ? "heeft-meldingen" : ""}" title="Meldingen" aria-label="Meldingen">
        ${MELDINGENBEL_SVG}
        ${totaal ? `<span class="meldingenBel-badge">${totaal > 99 ? "99+" : totaal}</span>` : ""}
      </button>
    </div>
  `);
  wrap.querySelector(".meldingenBel-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const nieuw = !meldingenOpen;
    // Een ander dropdown-menu in de navigatie dicht als dit er eentje opent, anders kunnen ze
    // elkaar overlappen (zie renderOnlineBel/renderWieBenIkMenu, die dit ook zo doen).
    onlineBelOpen = false;
    wieBenIkMenuOpen = false;
    meldingenOpen = nieuw;
    renderNav();
  });
  if (meldingenOpen){
    const dropdown = el(`<div class="meldingenDropdown"></div>`);
    dropdown.appendChild(el(`<div class="meldingenDropdown-titel">Meldingen</div>`));
    if (!items.length){
      dropdown.appendChild(el(`<div class="meldingenLeeg">Geen openstaande meldingen.</div>`));
    } else {
      items.forEach(item => {
        const row = el(`
          <button class="meldingenItem">
            <span>${escapeHtml(item.titel)}</span>
            <span class="chip chip-gold">${item.aantal}</span>
          </button>
        `);
        row.addEventListener("click", () => { meldingenOpen = false; item.ga(); });
        dropdown.appendChild(row);
      });
    }
    wrap.appendChild(dropdown);
    // Sluiten bij een klik buiten het belletje/dropdown; pas na deze render-cyclus koppelen, anders
    // vangt deze listener de klik op het belletje zelf die de dropdown net geopend heeft nog mee op.
    setTimeout(() => {
      meldingenSluiter = (e) => {
        if (!wrap.contains(e.target)){
          meldingenOpen = false;
          renderNav();
        }
      };
      document.addEventListener("click", meldingenSluiter);
    }, 0);
  }
  return wrap;
}
// Kleine groene bol als online-indicator naast een naam in de dropdown hieronder (zie .online-lid-dot
// in style.css); los opgetrokken functie zodat de markup op 1 plek staat i.p.v. 2x uitgeschreven.
const ONLINE_BEL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="19" height="19" aria-hidden="true"><path d="M17 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 5 18.5V20"/><circle cx="9.5" cy="7.5" r="3.5"/><path d="M16 8a2.5 2.5 0 0 1 2.5 2.5c0 1-.7 1.7-1.5 2.3"/><path d="M19 20v-1.5a3 3 0 0 0-1.6-2.66"/></svg>`;
// "Wie is online"-belletje in de navigatie, naast het meldingenbelletje (zelfde dropdown-patroon,
// zie renderMeldingenBel hierboven): toont het aantal leden dat de laatste ONLINE_STALE_MS nog een
// heartbeat stuurde (zie startOnlinePresence/abonneerOpOnlineLeden), met hun namen in de dropdown.
function renderOnlineBel(session){
  sluitOnlineBelDropdown();
  const items = actieveOnlineLeden();
  const aantal = items.length;
  const wrap = el(`
    <div class="meldingenBel-wrap">
      <button class="meldingenBel-btn online-bel-btn ${aantal ? "heeft-meldingen" : ""}" title="Wie is online" aria-label="Wie is online">
        ${ONLINE_BEL_SVG}
        ${aantal ? `<span class="meldingenBel-badge online-bel-badge">${aantal > 99 ? "99+" : aantal}</span>` : ""}
      </button>
    </div>
  `);
  wrap.querySelector(".meldingenBel-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const nieuw = !onlineBelOpen;
    meldingenOpen = false;
    wieBenIkMenuOpen = false;
    onlineBelOpen = nieuw;
    renderNav();
  });
  if (onlineBelOpen){
    const dropdown = el(`<div class="meldingenDropdown"></div>`);
    dropdown.appendChild(el(`<div class="meldingenDropdown-titel">Nu online</div>`));
    if (!items.length){
      dropdown.appendChild(el(`<div class="meldingenLeeg">Niemand momenteel online.</div>`));
    } else {
      items.forEach(([, lid]) => {
        dropdown.appendChild(el(`
          <div class="meldingenItem" style="cursor:default">
            <span><span class="online-lid-dot"></span>${escapeHtml(lid.naam)}</span>
          </div>
        `));
      });
    }
    wrap.appendChild(dropdown);
    // Zelfde reden als bij meldingenSluiter: pas na deze render-cyclus koppelen, anders vangt deze
    // listener de klik op het belletje zelf die de dropdown net geopend heeft nog mee op.
    setTimeout(() => {
      onlineBelSluiter = (e) => {
        if (!wrap.contains(e.target)){
          onlineBelOpen = false;
          renderNav();
        }
      };
      document.addEventListener("click", onlineBelSluiter);
    }, 0);
  }
  return wrap;
}
// Eigen naam rechtsboven in de navigatie: een klik opent een klein menu met "Profiel aanpassen"
// (het persoonlijk profiel, zie openLedenProfielBewerken) en "Wachtwoord wijzigen" (de eigen
// toegangscode, zie openWijzigCodeModal) &mdash; zelfde dropdown-patroon als het meldingenbelletje.
function renderWieBenIkMenu(session){
  sluitWieBenIkMenu();
  const wrap = el(`<div class="meldingenBel-wrap"></div>`);
  const btn = el(`<span id="wieBenIk" style="font-size:12px;color:var(--muted2);cursor:pointer;text-decoration:underline" title="Profiel &amp; toegangscode">${escapeHtml(session.naam)}</span>`);
  wrap.appendChild(btn);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const nieuw = !wieBenIkMenuOpen;
    meldingenOpen = false;
    onlineBelOpen = false;
    wieBenIkMenuOpen = nieuw;
    renderNav();
  });
  if (wieBenIkMenuOpen){
    const dropdown = el(`<div class="meldingenDropdown" style="width:220px"></div>`);
    const profielBtn = el(`<button class="meldingenItem"><span>Profiel aanpassen</span></button>`);
    profielBtn.addEventListener("click", () => { wieBenIkMenuOpen = false; openLedenProfielBewerken(session, session); });
    const codeBtn = el(`<button class="meldingenItem"><span>Wachtwoord wijzigen</span></button>`);
    codeBtn.addEventListener("click", () => { wieBenIkMenuOpen = false; openWijzigCodeModal(session); });
    dropdown.appendChild(profielBtn);
    dropdown.appendChild(codeBtn);
    wrap.appendChild(dropdown);
    setTimeout(() => {
      wieBenIkMenuSluiter = (e) => {
        if (!wrap.contains(e.target)){
          wieBenIkMenuOpen = false;
          renderNav();
        }
      };
      document.addEventListener("click", wieBenIkMenuSluiter);
    }, 0);
  }
  return wrap;
}
function renderNav(){
  const session = getSession();
  const nav = document.getElementById("navlinks");
  nav.innerHTML = "";

  const items = session
    ? [{ key: "home", label: "Home" }]
    : [];
  items.push({ key: "overons", label: "Over ons" });
  items.push({ key: "leden", label: "Ledenlijst" });
  if (session){
    items.push({ key: "dossiers", label: "Dossiers" });
    items.push({ key: "agenda", label: "Agenda" });
    // Geen aparte telbadge meer op deze tab zelf: die zat enkel voor Leiding (openstaandeExamenControles
    // is leeg voor iedereen anders), en diezelfde telling staat nu al in het meldingenbelletje (zie
    // renderMeldingenBel) — dat is voortaan de ene, centrale plek voor "waar moet ik nog iets doen".
    items.push({ key: "opleidingen", label: "Opleidingen" });
    // "Meldingen": enkel voor AE (daar komen de bijstandsaanvragen van de recherche binnen),
    // met het aantal nog niet-behandelde aanvragen als telbadge, zodat wie het ziet meteen weet of
    // er iets openstaat zonder de tab te moeten openen. Voor AE-leiding/admin zit diezelfde telling
    // intussen ook al in het meldingenbelletje (zie renderMeldingenBel/magBijstandsmeldingenBeslissen);
    // om dat niet dubbel te laten staan, toont de teltekst hier enkel voor wie dat belletje NIET
    // krijgt (een gewoon AE-lid, dat zelf niets met de aanvraag kan doen, maar wel mag opvolgen).
    if (eenhedenVan(session).includes("ae")){
      const nOpen = openstaandeBijstandsmeldingen().length;
      const toontAlInBelletje = magBijstandsmeldingenBeslissen(session);
      items.push({ key: "meldingen", label: "Meldingen" + (nOpen && !toontAlInBelletje ? ` (${nOpen})` : "") });
    }
    if (magBeheerZien(session)) items.push({ key: "beheer", label: "Beheer" });
  }

  // Mobiel hamburgermenu (zie .nav-toggle/.navlinks in style.css) terug toeklappen bij het
  // kiezen van een tab, zodat je niet telkens zelf het menu moet sluiten na elke navigatie.
  const sluitMobielMenu = () => document.getElementById("topnav").classList.remove("nav-open");

  items.forEach(item => {
    const btn = el(`<button class="navlink ${view.tab === item.key ? "active" : ""}">${item.label}</button>`);
    btn.addEventListener("click", () => { sluitMobielMenu(); go(item.key); });
    nav.appendChild(btn);
  });

  if (session){
    const who = el(`<div class="navlinks-who" style="display:flex;align-items:center;gap:16px"></div>`);
    who.appendChild(renderMeldingenBel(session));
    who.appendChild(renderOnlineBel(session));
    who.appendChild(renderWieBenIkMenu(session));
    who.appendChild(el(`<button class="btn btn-ghost btn-sm" id="logoutBtn">Afmelden</button>`));
    nav.appendChild(who);
    who.querySelector("#logoutBtn").addEventListener("click", () => { sluitMobielMenu(); logout(); });
  } else {
    const loginBtn = el(`<button class="btn btn-gold btn-sm">Aanmelden</button>`);
    loginBtn.addEventListener("click", () => { sluitMobielMenu(); openLoginModal(); });
    nav.appendChild(loginBtn);
  }
}

// Oogje om een wachtwoord-/toegangscodeveld tijdelijk leesbaar te maken i.p.v. de standaard bolletjes.
const OOG_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="18" height="18" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>`;
const OOG_DICHT_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="18" height="18" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-7-11-7a21.8 21.8 0 0 1 5.17-6.17M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

// Bouwt een wachtwoordveld (bolletjes i.p.v. leesbare tekst) met een oogje ernaast om het tijdelijk
// zichtbaar te maken. Na het inpluggen van deze HTML in de modal moet maakWachtwoordToggleWerkend(id)
// aangeroepen worden om het oogje te laten werken (zelfde patroon als andere modal-velden).
function wachtwoordVeldHtml(id, labelText, extraAttrs){
  return `<div class="field">
    <label>${labelText}</label>
    <div class="wachtwoord-wrap">
      <input id="${id}" type="password" ${extraAttrs || ""}>
      <button type="button" class="wachtwoord-toggle" data-for="${id}" title="Wachtwoord tonen" aria-label="Wachtwoord tonen">${OOG_SVG}</button>
    </div>
  </div>`;
}

function maakWachtwoordToggleWerkend(id){
  const btn = document.querySelector(`.wachtwoord-toggle[data-for="${id}"]`);
  const input = document.getElementById(id);
  if (!btn || !input) return;
  btn.addEventListener("click", () => {
    const tonen = input.type === "password";
    input.type = tonen ? "text" : "password";
    btn.innerHTML = tonen ? OOG_DICHT_SVG : OOG_SVG;
    btn.title = tonen ? "Wachtwoord verbergen" : "Wachtwoord tonen";
    btn.setAttribute("aria-label", btn.title);
  });
}

function openLoginModal(){
  openModal(`
    <div class="modal-head"><h2>Aanmelden</h2><button class="modal-close" id="mClose">&times;</button></div>
    ${wachtwoordVeldHtml("codeInput", "Toegangscode", "autofocus")}
    <div id="loginError" style="color:var(--red);font-size:12px;margin-bottom:10px;display:none">Ongeldige toegangscode.</div>
    <button class="btn btn-gold" id="doLogin" style="width:100%;justify-content:center">Aanmelden</button>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  maakWachtwoordToggleWerkend("codeInput");
  const doLogin = () => {
    const code = document.getElementById("codeInput").value;
    const btn = document.getElementById("doLogin");
    btn.disabled = true;
    login(code).then(ok => {
      btn.disabled = false;
      if (ok){
        closeModal();
        if (!pasPendingDeepLinkToe(getSession())) go("home");
      } else {
        document.getElementById("loginError").style.display = "block";
      }
    });
  };
  document.getElementById("doLogin").addEventListener("click", doLogin);
  document.getElementById("codeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
}

// Elk ingelogd lid kan zijn eigen toegangscode wijzigen naar iets persoonlijks, zodat de
// oorspronkelijk toegewezen code (vaak willekeurig gegenereerd) niet voorgoed hoeft te blijven.
function openWijzigCodeModal(session){
  // Eigen huidige code wordt enkel via een gericht get()-op-eigen-lid-ID opgevraagd (nooit een
  // list() over alle codes) — zie ledencodesRef hierboven.
  ledencodesRef.doc(String(session.id)).get().then(snap => {
    openWijzigCodeModalMetHuidigeCode(session, snap.exists ? snap.data().code : "");
  }).catch(err => {
    console.error("Ophalen huidige toegangscode mislukt:", err);
    openWijzigCodeModalMetHuidigeCode(session, "");
  });
}
function openWijzigCodeModalMetHuidigeCode(session, huidigeCode){
  openModal(`
    <div class="modal-head"><h2>Mijn toegangscode wijzigen</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="muted" style="font-size:13px;line-height:1.6;margin-bottom:14px">Huidige code: <strong>${escapeHtml(huidigeCode || "(geen)")}</strong>. Kies hieronder een nieuwe code (minstens 4 tekens, enkel letters en cijfers).</div>
    ${wachtwoordVeldHtml("nieuweCodeInput", "Nieuwe toegangscode", 'autofocus maxlength="20"')}
    <div id="codeWijzigenError" style="color:var(--red);font-size:12px;margin-bottom:10px;display:none"></div>
    <button class="btn btn-gold" id="doWijzigCode" style="width:100%;justify-content:center">Opslaan</button>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  maakWachtwoordToggleWerkend("nieuweCodeInput");
  const doWijzig = () => {
    const errEl = document.getElementById("codeWijzigenError");
    errEl.style.display = "none";
    const nieuw = document.getElementById("nieuweCodeInput").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (nieuw.length < 4){
      errEl.textContent = "De code moet minstens 4 letters/cijfers bevatten.";
      errEl.style.display = "block";
      return;
    }
    if (nieuw === huidigeCode){ closeModal(); return; }
    const btn = document.getElementById("doWijzigCode");
    btn.disabled = true;
    // Uniciteit checken via een gerichte get() op de kandidaat-code zelf (bestaat dat document
    // al, en zo ja voor een ander lid?) ipv een list() over alle codes.
    toegangscodesRef.doc(nieuw).get().then(snap => {
      if (snap.exists && snap.data().memberId !== session.id){
        btn.disabled = false;
        errEl.textContent = "Deze code is al in gebruik door iemand anders. Kies een andere.";
        errEl.style.display = "block";
        return;
      }
      const batch = firebase.firestore().batch();
      if (huidigeCode) batch.delete(toegangscodesRef.doc(huidigeCode));
      batch.set(toegangscodesRef.doc(nieuw), { memberId: session.id });
      batch.set(ledencodesRef.doc(String(session.id)), { code: nieuw });
      batch.commit().then(() => {
        const m = db.members.find(x => x.id === session.id);
        if (m) m.heeftCode = true;
        logActiviteit(session, "Eigen toegangscode gewijzigd");
        DB.save(db);
        closeModal();
        render();
      }).catch(err => {
        console.error("Opslaan nieuwe toegangscode mislukt:", err);
        btn.disabled = false;
        errEl.textContent = "Opslaan mislukt. Controleer je internetverbinding en probeer opnieuw.";
        errEl.style.display = "block";
      });
    }).catch(err => {
      console.error("Controleren toegangscode mislukt:", err);
      btn.disabled = false;
      errEl.textContent = "Controleren mislukt. Probeer opnieuw.";
      errEl.style.display = "block";
    });
  };
  document.getElementById("doWijzigCode").addEventListener("click", doWijzig);
  document.getElementById("nieuweCodeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") doWijzig(); });
}

/* ============================================================
   RENDER: pagina's
   ============================================================ */
function renderApp(){
  const app = document.getElementById("app");
  app.innerHTML = "";

  if (view.tab === "home") app.appendChild(renderHome(getSession()));
  else if (view.tab === "overons") app.appendChild(renderOverOns());
  else if (view.tab === "leden") app.appendChild(renderLeden(getSession()));
  else if (view.tab === "dossiers") app.appendChild(view.dossierId ? renderDossierToegang(view.dossierId, getSession()) : renderDossierLijst(getSession()));
  else if (view.tab === "agenda") app.appendChild(renderAgenda(getSession()));
  else if (view.tab === "opleidingen") app.appendChild(renderOpleidingen(getSession()));
  else if (view.tab === "meldingen") app.appendChild(renderMeldingen(getSession()));
  else if (view.tab === "beheer") app.appendChild(renderBeheer(getSession()));
  else app.appendChild(renderOverOns());
}

function renderOverOns(){
  const session = getSession();

  const wrap = el(`
    <div>
      <div class="hero">
        <div class="hero-glow" aria-hidden="true"></div>
        <div class="hero-text">
          <span class="chip chip-gold">RECHERCHE &amp; AE &middot; BelgiëPD</span>
          <div class="hero-title">Recherche &amp; AE<br>portaal</div>
          <div class="muted" style="font-size:15px;line-height:1.7;max-width:480px;margin:18px 0 26px">Eén platform voor twee diensten: de Recherche bouwt elk dossier chronologisch op, van eerste melding tot afsluiting, terwijl de AE instaat voor tactische ondersteuning en interventies. Elke dienst met zijn eigen werking, zichtbaar waar nodig &mdash; gescheiden waar het moet.</div>
          <div style="display:flex;gap:12px;flex-wrap:wrap">
            <button class="btn btn-gold" id="heroCta"></button>
          </div>
        </div>
        <div class="hero-badges" aria-hidden="true">
          <div class="hero-badge-single is-recherche"><img src="assets/logo.png" alt="" style="width:160px;height:160px;object-fit:contain"></div>
          <div class="hero-badge-divider"></div>
          <div class="hero-badge-single is-ae"><img src="assets/ae_logo.png" alt="" style="width:160px;height:160px;object-fit:contain"></div>
        </div>
      </div>

      <div class="section-title">Twee diensten, één platform</div>
      <div class="about-grid">
        <div class="card" style="display:flex;gap:16px;align-items:flex-start">
          <img src="assets/logo.png" alt="" class="about-logo" aria-hidden="true">
          <div>
            <div class="section-title" style="margin-bottom:10px">Over de Recherche</div>
            <div style="font-size:14px;line-height:1.7" class="muted">
              De Recherche onderzoekt complexe dossiers binnen BelgiëPD, van eerste melding tot afsluiting. Iedereen start als basisrechercheur; na opleiding kan verder gespecialiseerd worden in Observatie (OBN), het technisch labo (CSI) of Gerichte Opsporingen (GO).
            </div>
          </div>
        </div>

        <div class="card" style="display:flex;gap:16px;align-items:flex-start">
          <img src="assets/ae_logo.png" alt="" class="about-logo" aria-hidden="true">
          <div>
            <div class="section-title" style="margin-bottom:10px">Over de AE</div>
            <div style="font-size:14px;line-height:1.7" class="muted">
              De Arrestatie-eenheid (AE) levert gespecialiseerde tactische ondersteuning waar een regulier optreden niet volstaat: gerichte interventies, risicovolle aanhoudingen en versterkte huiszoekingen in samenwerking met de Recherche en andere diensten. De AE bestaat uit twee afdelingen met elk hun eigen rol, opleiding en specialisaties, en werkt &mdash; net als de Recherche &mdash; met een vaste structuur: Leiding stuurt de afdeling aan, een Teamleider leidt de ploeg op het terrein, en Operators voeren de opdracht uit.
            </div>
          </div>
        </div>
      </div>

      <div class="org-split">
        <div>
          <div class="section-title" id="specSection">Specialisaties &mdash; Recherche</div>
          <div class="org-wrap">
            <div class="card org-top-card">
              <img src="assets/logo.png" alt="" class="org-top-logo" aria-hidden="true">
              <div class="org-title">Recherche</div>
              <div class="org-subtitle">Leiding &middot; Hoofdrechercheur &middot; Rechercheur</div>
              <div class="muted" style="font-size:13px;line-height:1.6">Doorgedreven onderzoek en dossieropbouw.<br>De fundering waaruit elke specialisatie verder kan groeien.</div>
            </div>
            <div class="org-stem"></div>
            <div class="org-row">
              <div class="org-branch">
                <div class="card">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="margin-bottom:8px"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" stroke="#d8b36a" stroke-width="1.6"/><circle cx="12" cy="12" r="3" stroke="#d8b36a" stroke-width="1.6"/></svg>
                  <div style="font-size:15px;font-weight:700;margin-bottom:6px">OBN</div>
                  <div class="org-subtitle">Observatie</div>
                  <div class="muted" style="font-size:13px;line-height:1.5">Discreet volgen van doelwitten.</div>
                </div>
              </div>
              <div class="org-branch">
                <div class="card">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="margin-bottom:8px"><circle cx="10" cy="10" r="7" stroke="#d8b36a" stroke-width="1.6"/><line x1="15" y1="15" x2="21" y2="21" stroke="#d8b36a" stroke-width="1.8" stroke-linecap="round"/></svg>
                  <div style="font-size:15px;font-weight:700;margin-bottom:6px">CSI</div>
                  <div class="org-subtitle">Labo van Technische en Wetenschappelijke Politie</div>
                  <div class="muted" style="font-size:13px;line-height:1.5">Sporenonderzoek.</div>
                </div>
              </div>
              <div class="org-branch">
                <div class="card">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="margin-bottom:8px"><circle cx="12" cy="12" r="9" stroke="#d8b36a" stroke-width="1.4"/><circle cx="12" cy="12" r="3.2" stroke="#d8b36a" stroke-width="1.4"/><line x1="12" y1="1" x2="12" y2="5" stroke="#d8b36a" stroke-width="1.4"/><line x1="12" y1="19" x2="12" y2="23" stroke="#d8b36a" stroke-width="1.4"/><line x1="1" y1="12" x2="5" y2="12" stroke="#d8b36a" stroke-width="1.4"/><line x1="19" y1="12" x2="23" y2="12" stroke="#d8b36a" stroke-width="1.4"/></svg>
                  <div style="font-size:15px;font-weight:700;margin-bottom:6px">GO</div>
                  <div class="org-subtitle">Gerichte Opsporingen</div>
                  <div class="muted" style="font-size:13px;line-height:1.5">Versterkte huiszoekingen.<br>Tussenschakel met partners.</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div class="section-title">Specialisaties &mdash; AE</div>
          <div class="org-wrap is-ae">
            <div class="card org-top-card">
              <img src="assets/ae_logo.png" alt="" class="org-top-logo" aria-hidden="true">
              <div class="org-title">Arrestatie-eenheid</div>
              <div class="org-subtitle">Leiding &middot; Teamleider &middot; Operator</div>
              <div class="muted" style="font-size:13px;line-height:1.6">Twee afdelingen, elk met een eigen specialisaties.</div>
            </div>
            <div class="org-stem"></div>
            <div class="org-row org-row-2">
              <div class="org-branch">
                <div class="card">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="margin-bottom:8px"><path d="M12 2L2 7l10 5 10-5-10-5z" stroke="#6a9ed8" stroke-width="1.6"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5" stroke="#6a9ed8" stroke-width="1.6"/></svg>
                  <div style="font-size:15px;font-weight:700;margin-bottom:2px">AE-Tactisch</div>
                  <div class="org-subtitle">Roepnaam: EAGLE</div>
                  <div class="muted" style="font-size:13px;line-height:1.5;margin:8px 0">Planning en uitvoering van tactische operaties en huiszoekingen.</div>
                  <div>${aeSpecialisatieOpties("tactisch").map(s => `<span class="chip chip-muted" style="margin:0 4px 4px 0">${escapeHtml(s.naam)}</span>`).join("")}</div>
                </div>
              </div>
              <div class="org-branch">
                <div class="card">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="margin-bottom:8px"><path d="M12 2v20M4 6l16 12M20 6L4 18" stroke="#6a9ed8" stroke-width="1.6"/></svg>
                  <div style="font-size:15px;font-weight:700;margin-bottom:2px">AE-Interventie</div>
                  <div class="org-subtitle">Roepnaam: FALCON</div>
                  <div class="muted" style="font-size:13px;line-height:1.5;margin:8px 0">Snelle, directe interventies en crisisrespons.</div>
                  <div>${aeSpecialisatieOpties("interventie").map(s => `<span class="chip chip-muted" style="margin:0 4px 4px 0">${escapeHtml(s.naam)}</span>`).join("")}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `);

  const cta = wrap.querySelector("#heroCta");
  if (session){
    cta.textContent = "Bekijk dossiers";
    cta.addEventListener("click", () => go("dossiers"));
  } else {
    cta.textContent = "Aanmelden om te starten";
    cta.addEventListener("click", openLoginModal);
  }
  return wrap;
}

// "Home": eerste scherm na aanmelden &mdash; cijfers + mededelingen. "Over ons" blijft de statische
// infopagina (hero + organisatiestructuur) die voor iedereen hetzelfde is.
function renderHome(session){
  const openCount = db.dossiers.filter(d => d.status === "open").length;
  const opsporingCount = db.dossiers.filter(d => d.status === "open" && d.opsporing).length;
  const ledenCount = zichtbareLeden().length;
  const docCount = db.dossiers.reduce((sum, d) => sum + d.documenten.length, 0);
  // "Mijn overzicht": enkel voor een aangemelde gebruiker, meteen onder de begroeting (zie
  // computeEigenStats) &mdash; de persoonlijke tegenhanger van de algemene dienstcijfers eronder.
  const eigenStats = computeEigenStats(session);

  const wrap = el(`
    <div>
      <div class="section-title">Welkom terug${session && session.naam ? ", " + session.naam : ""}</div>
      ${session ? `
      <div class="hint" style="margin-bottom:8px">Mijn overzicht</div>
      <div class="stat-row" style="margin-bottom:28px">
        <div class="stat-card"><div class="stat-num">${eigenStats.documenten}</div><div class="stat-lbl">Documenten geschreven</div></div>
        <div class="stat-card"><div class="stat-num">${eigenStats.aanvullingen}</div><div class="stat-lbl">Aanvullingen toegevoegd</div></div>
        <div class="stat-card"><div class="stat-num">${eigenStats.aanwezig}</div><div class="stat-lbl">Aanwezig bij</div></div>
      </div>` : ""}

      <div class="section-title">Dienst in cijfers</div>
      <div class="stat-row">
        <div class="stat-card"><div class="stat-num">${openCount}</div><div class="stat-lbl">Open dossiers</div></div>
        <div class="stat-card ${opsporingCount ? "stat-card-alert" : ""}"><div class="stat-num">${opsporingCount}</div><div class="stat-lbl">Actieve opsporingen</div></div>
        <div class="stat-card"><div class="stat-num">${ledenCount}</div><div class="stat-lbl">Leden in dienst</div></div>
        <div class="stat-card"><div class="stat-num">${docCount}</div><div class="stat-lbl">Documenten verwerkt</div></div>
      </div>

      <div class="section-title" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:28px">
        <span>Mededelingen</span>
        ${magMededelingenBeheren(session) ? `<button class="btn btn-gold btn-sm" id="newMededelingBtn">+ Mededeling</button>` : ""}
      </div>
      <div id="mededelingenSectieWrap" style="margin-top:12px"></div>
    </div>
  `);

  const mededelingenWrap = wrap.querySelector("#mededelingenSectieWrap");
  if (mededelingenWrap) mededelingenWrap.appendChild(mededelingenSectieHtml(session));
  const newMededelingBtn = wrap.querySelector("#newMededelingBtn");
  if (newMededelingBtn) newMededelingBtn.addEventListener("click", () => openMededelingForm(null));

  return wrap;
}

// Bouwt één ledentabel op voor een gegeven groep (Recherche, AE-Tactisch of AE-Interventie).
// "rijen" is geen ledenlijst meer maar een lijst van {member, toewijzing}-paren: een lid dat zowel
// Recherche als AE combineert (of binnen de AE beide afdelingen) staat dan in élke groep waar het
// een toewijzing voor heeft, telkens met de rol/specialisaties/callsign van die ene toewijzing.
function ledenTabelHtml(titel, rijen, session){
  // Vaste kolombreedtes (table-layout:fixed) zodat de kolommen niet meer verschuiven per rij
  // (bv. "Rechercheur in opleiding" vs. "Leiding") &mdash; enkel "Specialisatie(s)" rekt mee uit.
  // titel is optioneel: bij een dienst met één enkele tabel (Recherche) staat de naam al in de
  // grotere ledengroep-header erboven, dus dan geen extra subtitel nodig.
  // Een rij is enkel aanklikbaar (opent het persoonlijk profiel) voor een aangemelde gebruiker: de
  // Ledenlijst zelf blijft ook zichtbaar zonder aan te melden, maar het profiel (foto, bio,
  // statistieken,...) is bewust enkel voor leden van het korps.
  const klikbaar = !!session;
  const wrap = el(`<div style="margin-bottom:28px">
    ${titel ? `<div class="section-title" style="margin-bottom:12px">${titel}</div>` : ""}
    <div class="card" style="padding:0;overflow-x:auto">
      <table class="simple" style="table-layout:fixed">
        <colgroup><col style="width:90px"><col style="width:118px"><col style="width:155px"><col style="width:190px"><col></colgroup>
        <thead><tr><th>Status</th><th>Callsign</th><th>Naam</th><th>Rol</th><th>Specialisatie(s)</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
  </div>`);
  const body = wrap.querySelector("tbody");
  if (!rijen.length) body.appendChild(el(`<tr><td colspan="5" class="muted" style="font-size:13px">Nog geen leden.</td></tr>`));
  rijen.sort((a, b) => (a.member.volgorde ?? 0) - (b.member.volgorde ?? 0)).forEach(({ member: m, toewijzing: t }) => {
    const rij = el(`<tr${klikbaar ? ` class="rij-klikbaar" title="Bekijk profiel van ${escapeHtml(m.naam)}"` : ""}>
      <td><span class="chip ${statusChipClass(m.status)}">${m.status || "Actief"}</span></td>
      <td class="mono" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${t.callsign || "&mdash;"}</td>
      <td style="font-weight:600;overflow:hidden"><div style="display:flex;align-items:center;gap:10px;min-width:0"><span style="flex:none">${avatarHtml(m, 28)}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(m.naam)}</span></div></td>
      <td style="overflow:hidden"><span class="chip ${rolChipClass(t.rol)}" style="max-width:100%;overflow:hidden;text-overflow:ellipsis">${rolLabel(t.rol, t.eenheid)}</span></td>
      <td><div style="display:flex;flex-wrap:nowrap;gap:5px;overflow-x:auto;padding-bottom:2px">${t.specialisaties.map(s => `<span class="chip chip-muted" style="white-space:nowrap;flex:none;padding:3px 9px">${escapeHtml(specialisatieNaam(s))}</span>`).join("") || "&mdash;"}</div></td>
    </tr>`);
    if (klikbaar) rij.addEventListener("click", () => openLedenProfiel(m, session));
    body.appendChild(rij);
  });
  wireAvatars(body);
  return wrap;
}
// Eén {member, toewijzing}-rij per toewijzing die een lid heeft binnen deze eenheid (en, voor de
// AE, deze afdeling) &mdash; dat is normaal maar één rij, maar wordt er met opzet twee als iemand
// toevallig twee toewijzingen binnen dezelfde groep zou hebben.
function ledenRijenVoor(leden, eenheidKey, afdelingKey){
  return leden.flatMap(m => toewijzingenVoorEenheid(m, eenheidKey)
    .filter(t => eenheidKey !== "ae" || (t.afdeling || "tactisch") === afdelingKey)
    .map(t => ({ member: m, toewijzing: t })));
}
// Duidelijke dienst-header boven elke groep (logo + grotere titel), zodat meteen zichtbaar is
// welke dienst volgt &mdash; zelfde logo's als de hero/over-ons-kaarten, nu ook hier hergebruikt.
function ledenGroepHeaderHtml(logoSrc, titel){
  return el(`<div class="ledengroep-header">
    <img src="${logoSrc}" alt="" class="ledengroep-logo">
    <span class="ledengroep-titel">${titel}</span>
  </div>`);
}
function renderLeden(session){
  const alleLeden = zichtbareLeden();
  const wrap = el(`<div></div>`);
  wrap.appendChild(ledenGroepHeaderHtml("assets/logo.png", "Recherche"));
  wrap.appendChild(ledenTabelHtml(null, ledenRijenVoor(alleLeden, "recherche"), session));
  // AE-integratie: binnen de AE zijn er twee afdelingen met elk hun eigen specialisaties/rollen
  // (zie AE_SPECIALISATIES), dus die tonen we als aparte tabellen onder dezelfde AE-header i.p.v.
  // één gemengde AE-lijst.
  wrap.appendChild(ledenGroepHeaderHtml("assets/ae_logo.png", "Arrestatie Eenheid"));
  wrap.appendChild(ledenTabelHtml(AE_AFDELING_LABEL.tactisch, ledenRijenVoor(alleLeden, "ae", "tactisch"), session));
  wrap.appendChild(ledenTabelHtml(AE_AFDELING_LABEL.interventie, ledenRijenVoor(alleLeden, "ae", "interventie"), session));
  return wrap;
}

/* ---------------- Persoonlijk profiel ---------------- */
// Toont het volledig profiel van een lid: algemene gegevens (foto, naam, dienst(en), callsign(s),
// status, rol, specialisaties), dienstgegevens (lid sinds, laatst actief) en persoonlijke gegevens
// (verjaardag, bio). "Bewerken" (foto/bio/verjaardag) is enkel zichtbaar voor het lid zelf of een
// admin &mdash; "Lid sinds" blijft bewust een apart, administratief veld, aangepast via
// Ledenbeheer (zie openMemberForm), niet hier.
// Kleine feestversiering bovenaan het profiel, enkel getoond als het vandaag iemands verjaardag
// is (zie isVandaagVerjaardag): een slingertje met vlaggetjes net binnen de rand van de profielkop,
// en wat vallende confetti. Allebei pure SVG/CSS (geen afbeeldingen nodig) en bewust subtiel &mdash;
// dit moet een leuke verrassing zijn, geen afleiding van de rest van het profiel.
function profielSlingersHtml(){
  const kleuren = ["#d8b36a", "#8a5a5a", "#6a9ed8", "#7a9a6a"];
  const n = 9;
  let vlaggetjes = "";
  for (let i = 0; i < n; i++){
    const x = ((i + 0.5) / n) * 100;
    vlaggetjes += `<polygon points="${(x - 3.2).toFixed(1)},2 ${(x + 3.2).toFixed(1)},2 ${x.toFixed(1)},16" fill="${kleuren[i % kleuren.length]}"/>`;
  }
  return `<svg viewBox="0 0 100 20" preserveAspectRatio="none" style="width:100%;height:20px;display:block;position:relative;z-index:1" aria-hidden="true">
    <line x1="0" y1="2" x2="100" y2="2" stroke="#6b5a35" stroke-width="1.5"/>
    ${vlaggetjes}
  </svg>`;
}
function profielConfettiHtml(){
  const kleuren = ["#d8b36a", "#e36a6a", "#6a9ed8", "#7a9a6a", "#b48ae0"];
  let out = "";
  for (let i = 0; i < 14; i++){
    const links = Math.round(Math.random() * 94) + 2;
    const vertraging = (Math.random() * 2).toFixed(2);
    const duur = (2 + Math.random() * 1.2).toFixed(2);
    out += `<span class="profiel-confetti" style="left:${links}%;background:${kleuren[i % kleuren.length]};animation-delay:${vertraging}s;animation-duration:${duur}s"></span>`;
  }
  return out;
}
function openLedenProfiel(m, session){
  const liveM = vindLeefMember(m.id) || m;
  const magBewerken = !!session && (session.id === liveM.id || isAdmin(session));
  const toewijzingenHtml = (liveM.toewijzingen || []).map(t => {
    const eenheidLabel = t.eenheid === "ae" ? (AE_AFDELING_LABEL[t.afdeling || "tactisch"]) : "Recherche";
    const accent = t.eenheid === "ae" ? "var(--ae-blue)" : "var(--blue)";
    return `
    <div class="card" style="margin-bottom:10px;padding:14px 16px;border-left:3px solid ${accent}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <div style="font-size:14px;font-weight:800;color:${accent}">${eenheidLabel}</div>
          <div style="margin-top:6px"><span class="chip ${rolChipClass(t.rol)}">${rolLabel(t.rol, t.eenheid)}</span></div>
        </div>
        ${t.callsign ? `<div class="mono" style="font-size:13px;font-weight:700;color:var(--muted);white-space:nowrap">${escapeHtml(t.callsign)}</div>` : ""}
      </div>
      ${t.specialisaties && t.specialisaties.length ? `
      <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border2)">
        <div class="muted" style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin-bottom:7px">Specialisaties</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${t.specialisaties.map(s => `<span class="chip chip-muted">${escapeHtml(specialisatieNaam(s))}</span>`).join("")}</div>
      </div>` : ""}
    </div>`;
  }).join("") || `<div class="muted" style="font-size:13px">Geen toewijzingen.</div>`;
  const jarig = isVandaagVerjaardag(liveM.verjaardag);
  openModal(`
    <div class="modal-head"><h2>Profiel</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="card profiel-kop" style="margin-bottom:18px;${jarig ? "border-color:var(--gold)" : ""}">
      ${jarig ? profielSlingersHtml() : ""}
      <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;${jarig ? "margin-top:6px" : ""}">
        <div style="position:relative;flex:0 0 auto">
          <div style="width:88px;height:88px;border-radius:50%;padding:2px;background:${jarig ? "linear-gradient(135deg,var(--gold),#8a6a2a)" : "var(--border2)"}">
            ${avatarHtml(liveM, 84)}
          </div>
          ${jarig ? `<div style="position:absolute;top:-18px;left:50%;transform:translateX(-50%) rotate(-10deg);font-size:28px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))" title="Jarig vandaag!">&#128081;</div>` : ""}
        </div>
        <div style="flex:1;min-width:140px">
          <div style="font-size:19px;font-weight:800">${escapeHtml(liveM.naam)}</div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap">
            <span class="chip ${statusChipClass(liveM.status)}">${liveM.status || "Actief"}</span>
            ${jarig ? `<span class="chip chip-gold">&#127881; Jarig vandaag!</span>` : ""}
          </div>
        </div>
        ${magBewerken ? `<button class="btn btn-ghost btn-sm" style="flex:0 0 auto" id="editProfielBtn">Bewerken</button>` : ""}
      </div>
      ${jarig ? profielConfettiHtml() : ""}
    </div>
    <div class="hint" style="margin-bottom:8px">Dienst(en)</div>
    ${toewijzingenHtml}
    <div class="hint" style="margin:16px 0 8px">Dienstgegevens</div>
    <div class="card" style="display:flex;gap:24px;flex-wrap:wrap;margin-bottom:16px">
      <div><div class="muted" style="font-size:11px">Lid sinds</div><div style="font-weight:700">${liveM.lidSinds || "Onbekend"}</div></div>
      <div><div class="muted" style="font-size:11px">Laatst actief</div><div style="font-weight:700">${laatstActiefWeergave(liveM.laatstActief)}</div></div>
    </div>
    ${(liveM.verjaardag || liveM.bio) ? `
    <div class="hint" style="margin-bottom:8px">Persoonlijke gegevens</div>
    <div class="card" style="margin-bottom:16px">
      ${liveM.verjaardag ? `<div style="margin-bottom:${liveM.bio ? "10px" : "0"}"><div class="muted" style="font-size:11px">Verjaardag</div><div style="font-weight:700">${verjaardagWeergave(liveM.verjaardag)}</div></div>` : ""}
      ${liveM.bio ? `<div class="verslag-tekst">${renderSectieTekst(liveM.bio)}</div>` : ""}
    </div>` : ""}
  `, true, { geenWijzigingen: true });
  wireAvatars(document.getElementById("modal-root"));
  document.getElementById("mClose").addEventListener("click", closeModal);
  const editBtn = document.getElementById("editProfielBtn");
  if (editBtn) editBtn.addEventListener("click", () => { closeModal(); openLedenProfielBewerken(liveM, session); });
}
// Bewerkformulier voor de persoonlijke profielvelden (foto/bio/verjaardag) &mdash; niet voor de
// dienst-/toewijzingsgegevens, die horen bij Ledenbeheer (openMemberForm).
function openLedenProfielBewerken(m, session){
  pendingVerwijderdeFotoIds = [];
  const memberId = m.id;
  const state = { profielFoto: m.profielFoto || null, bio: m.bio || "", verjaardag: m.verjaardag || "" };
  openModal(`
    <div class="modal-head"><h2>Profiel bewerken</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Profielfoto</label><div id="profielFotoWrap"></div></div>
    <div class="field"><label>Verjaardag (optioneel)</label><input class="mono" id="fVerjaardag" value="${state.verjaardag}" placeholder="DD/MM" maxlength="5"></div>
    <div class="field"><label>Korte bio / voorstelling (optioneel)</label>
      <div class="quill-fBio"></div>
      <textarea id="fBio" rows="4" style="resize:vertical">${state.bio}</textarea>
    </div>
    <button class="btn btn-gold" id="saveProfiel" style="width:100%;justify-content:center;margin-top:10px">Opslaan</button>
  `, true);
  document.getElementById("mClose").addEventListener("click", closeModal);
  maakProfielFotoWidget(document.getElementById("profielFotoWrap"), state, session);
  const fVerjaardagEl = document.getElementById("fVerjaardag");
  fVerjaardagEl.addEventListener("input", (e) => {
    const d = e.target.value.replace(/[^\d]/g, "").slice(0, 4);
    e.target.value = d.length > 2 ? d.slice(0, 2) + "/" + d.slice(2) : d;
    state.verjaardag = e.target.value;
  });
  document.getElementById("fBio").addEventListener("input", (e) => { state.bio = e.target.value; });
  wireVeldQuillEditor(document.getElementById("modal-root"), ".quill-fBio", "#fBio");
  document.getElementById("saveProfiel").addEventListener("click", () => {
    if (state.verjaardag && !/^([0-2]\d|3[01])\/(0\d|1[0-2])$/.test(state.verjaardag)){
      alert("De verjaardag is niet geldig (DD/MM).");
      return;
    }
    const liveMember = vindLeefMember(memberId);
    if (!liveMember){ alert("Dit lid bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
    liveMember.profielFoto = state.profielFoto;
    liveMember.bio = sectieTekstTrim(state.bio);
    liveMember.verjaardag = state.verjaardag.trim();
    logActiviteit(session, session.id === memberId ? "Eigen profiel bijgewerkt" : `Profiel bijgewerkt: "${liveMember.naam}"`);
    flushPendingVerwijderdeFotoIds();
    DB.save(db);
    closeModal();
    openLedenProfiel(liveMember, session);
  });
}

/* ---------------- Agenda ---------------- */
// Vaste types + chipkleur. Bewust geen icoontjes/emoji's hier: dit onderdeel moet er sober en
// professioneel uitzien (expliciete vraag), dus enkel tekst + een neutrale chipkleur per type.
const AGENDA_TYPES = ["Operatie", "Training", "Opleiding", "Meeting", "Evenement", "Andere"];
const AGENDA_TYPE_CHIP = { "Operatie": "chip-gold", "Training": "chip-status-open", "Opleiding": "chip-type", "Meeting": "chip-open", "Evenement": "chip-bronze", "Andere": "chip-muted" };
// AE-integratie: een agendapunt hoort bij "recherche" (LRD), "ae", of "beide" (gezamenlijk, bv.
// een versterkte huiszoeking waar beide diensten bij betrokken zijn). De Agenda zelf blijft dus
// één gedeelde tab (zoals eerder afgesproken), maar elk punt kan nu wel afgeschermd worden tot
// één dienst &mdash; enkel de admin ziet altijd alles.
const AGENDA_SCOPE_OPTIES = [{ key: "recherche", label: "LRD" }, { key: "ae", label: "AE" }, { key: "beide", label: "LRD en AE" }];
const AGENDA_SCOPE_LABEL = { recherche: "LRD", ae: "AE", beide: "LRD en AE" };
const AGENDA_SCOPE_CHIP = { recherche: "chip-muted", ae: "chip-silver", beide: "chip-bronze" };
function agendaZichtbaarVoor(session, item){
  if (isAdmin(session)) return true;
  const scope = item.scope || "beide";
  if (scope === "beide") return true;
  return eenhedenVan(session).includes(scope);
}
const AGENDA_AANWEZIG_STATUSSEN = [
  { key: "aanwezig", label: "Aanwezig", chipActief: "chip-status-open" },
  { key: "twijfel", label: "Niet zeker", chipActief: "chip-gold" },
  { key: "afwezig", label: "Afwezig", chipActief: "chip-alert" }
];
// Zelfde groep (leiding/hoofdrechercheur/admin) als mag toevoegen/toewijzen in de takenlijst
// (zie renderActiesCard): een gewoon lid mag de agenda enkel bekijken en zijn eigen aanwezigheid
// aanduiden, niet het agendapunt zelf aanmaken/bewerken/verwijderen.
function magAgendaBeheren(session){
  return heeftRol(session, ["leiding", "hoofdrechercheur"]) || isAdmin(session);
}
// Zelfde groep als magAgendaBeheren (leiding/hoofdrechercheur(-teamleider)/admin) mag een
// mededeling plaatsen/bewerken/verwijderen; een gewoon lid mag mededelingen enkel lezen.
function magMededelingenBeheren(session){
  return magAgendaBeheren(session);
}
// Elk ingelogd lid mag een agendapunt voorstellen (status "voorgesteld"); enkel leiding/
// hoofdrechercheur/admin kan zo'n voorstel goedkeuren (status "goedgekeurd") of afwijzen.
// Telt, per aanwezigheidsstatus, hoeveel (en welke) zichtbare leden zich zo aangeduid hebben.
// Verborgen leden (zie zichtbareLeden) tellen bewust niet mee.
function agendaAanwezigheidSamenvatting(item){
  const stat = { aanwezig: [], twijfel: [], afwezig: [] };
  const aanwezigheid = item.aanwezigheid || {};
  zichtbareLeden().forEach(m => {
    const st = aanwezigheid[String(m.id)];
    if (st && stat[st]) stat[st].push(m.naam);
  });
  return stat;
}
// Kort, modern Discord-berichtje in dezelfde stijl als genereerDiscordMelding bij documenten:
// geen inhoud, enkel waar/wanneer het over gaat en een diepe link naar het agendapunt zelf.
// Bewust geen emoji in de kop: hetzelfde soberder, professioneler opzet als de rest van de agenda.
function genereerAgendaDiscordMelding(item){
  const organisator = discordEscape(item.organisator);
  const datumTijd = item.tijd ? `${item.datum} om ${item.tijd} uur` : item.datum;
  const meta = `**${item.type}**${organisator ? " · " + organisator : ""} · ${datumTijd}`;
  const link = portaalLink(null, null, item.id);
  return `### ${discordEscape(item.titel)}\n${meta}\n[Bekijk in het portaal](${link})`;
}
// Bouwt de maandkalender bovenaan de Agenda-tab: een klassiek maandrooster (ma-zo) met een
// stipje op elke dag waarop minstens één agendapunt valt. Klikken op zo'n dag scrollt naar en
// markeert het eerste agendapunt van die dag in de lijst eronder (zelfde hergebruikte
// .agenda-highlight-stijl als bij de deep-link-navigatie).
function agendaKalenderHtml(jaar, maand, alleItems){
  const eersteDag = new Date(jaar, maand, 1);
  const totaalDagen = new Date(jaar, maand + 1, 0).getDate();
  const startKolom = (eersteDag.getDay() + 6) % 7; // 0 = maandag
  const vandaag = new Date();
  const maandNamen = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
  const perDag = {};
  alleItems.forEach(it => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(it.datum || "").trim());
    if (!m) return;
    if (+m[3] === jaar && +m[2] - 1 === maand){
      const dag = +m[1];
      (perDag[dag] = perDag[dag] || []).push(it);
    }
  });
  let cellen = "";
  for (let i = 0; i < startKolom; i++) cellen += `<div class="agenda-kal-dag agenda-kal-leeg"></div>`;
  for (let d = 1; d <= totaalDagen; d++){
    const dagItems = perDag[d] || [];
    const isVandaag = vandaag.getFullYear() === jaar && vandaag.getMonth() === maand && vandaag.getDate() === d;
    cellen += `<div class="agenda-kal-dag ${dagItems.length ? "agenda-kal-heeft-items" : ""} ${isVandaag ? "agenda-kal-vandaag" : ""}" data-agenda-dag="${d}" title="${dagItems.map(it => it.titel).join(", ")}">
      <span class="agenda-kal-nr">${d}</span>
      ${dagItems.length ? `<span class="agenda-kal-stip"></span>` : ""}
    </div>`;
  }
  return `
    <div class="card agenda-kalender" style="margin-bottom:18px">
      <div class="row" style="margin-bottom:12px">
        <button class="btn btn-ghost btn-sm" id="agendaKalPrev">&larr;</button>
        <div style="font-weight:700;font-size:13px;text-align:center;flex:1">${maandNamen[maand]} ${jaar}</div>
        <button class="btn btn-ghost btn-sm" id="agendaKalNext">&rarr;</button>
      </div>
      <div class="agenda-kal-weekdagen"><span>ma</span><span>di</span><span>wo</span><span>do</span><span>vr</span><span>za</span><span>zo</span></div>
      <div class="agenda-kal-grid">${cellen}</div>
    </div>
  `;
}
function renderAgenda(session){
  const canBeheer = magAgendaBeheren(session);
  const nuKey = dateSortKey(nuAlsDatum(), nuAlsDatumTijd().split(" ")[1]);
  // De kalender, de aankomend/afgelopen-lijsten en de maandkalender tonen enkel goedgekeurde
  // agendapunten; voorstellen die nog op goedkeuring wachten krijgen een eigen sectie (zie
  // voorstellen hieronder) en komen pas in deze lijsten/kalender terecht zodra ze goedgekeurd zijn.
  // AE-integratie: daarnaast wordt alles meteen ook afgeschermd per scope (LRD/AE/beide) &mdash;
  // enkel de admin ziet altijd alles.
  const zichtbaar = (db.agenda || []).filter(x => agendaZichtbaarVoor(session, x));
  const goedgekeurd = zichtbaar.filter(x => (x.status || "goedgekeurd") === "goedgekeurd");
  const voorstellen = sortChronologisch(zichtbaar.filter(x => x.status === "voorgesteld"), x => x.datum, x => x.tijd);
  const chronologisch = sortChronologisch(goedgekeurd, x => x.datum, x => x.tijd);
  const aankomend = chronologisch.filter(x => dateSortKey(x.datum, x.tijd) >= nuKey);
  const afgelopen = chronologisch.filter(x => dateSortKey(x.datum, x.tijd) < nuKey).reverse();
  const nu = new Date();
  if (!view.agendaMaand) view.agendaMaand = { jaar: nu.getFullYear(), maand: nu.getMonth() };

  const itemRow = (item, context) => {
    // context: "aankomend" (goedgekeurd, nog te komen) | "afgelopen" (goedgekeurd, voorbij) |
    // "voorstel" (nog niet goedgekeurd)
    const isVoorstel = context === "voorstel";
    const magNogIntekenen = context === "aankomend";
    const dossierObj = item.dossierId ? db.dossiers.find(d => d.id === item.dossierId) : null;
    let aanwezigheidHtml = "";
    let rsvpHtml = "";
    if (!isVoorstel){
      const samenvatting = agendaAanwezigheidSamenvatting(item);
      const mijnStatus = session ? (item.aanwezigheid || {})[String(session.id)] : null;
      // Namen staan rechtstreeks uitgeschreven (niet enkel via hover): dat werkt ook op mobiel
      // en maakt in één oogopslag duidelijk wie al gereageerd heeft.
      aanwezigheidHtml = `<div style="margin-top:10px;display:flex;flex-direction:column;gap:3px">
        ${AGENDA_AANWEZIG_STATUSSEN.map(s => {
          const namen = samenvatting[s.key];
          return `<div style="font-size:12px"><span class="muted">${s.label} (${namen.length}):</span> ${namen.length ? namen.join(", ") : '<span class="muted">&mdash;</span>'}</div>`;
        }).join("")}
      </div>`;
      rsvpHtml = (session && magNogIntekenen) ? `
        <div class="row" style="gap:6px;margin-top:10px">
          ${AGENDA_AANWEZIG_STATUSSEN.map(s => `<span class="chip ${mijnStatus === s.key ? s.chipActief : "chip-muted"} rsvp-btn" data-status="${s.key}" style="cursor:pointer;font-weight:${mijnStatus === s.key ? "700" : "400"}">${s.label}</span>`).join("")}
        </div>
      ` : "";
    }
    const voorsteldoorHtml = isVoorstel ? `<div class="hint" style="margin-top:4px">Voorgesteld door: ${item.aangemaaktDoor}</div>` : "";
    const mijnVoorstel = isVoorstel && session && session.naam === item.aangemaaktDoor;
    const actiesHtml = isVoorstel
      ? `${canBeheer ? `<button class="btn btn-ghost btn-sm edit-agenda-btn">Bewerken</button><button class="btn btn-gold btn-sm goedkeuren-btn">Goedkeuren</button><button class="btn btn-danger btn-sm afwijzen-btn">Afwijzen</button>` : ""}${(mijnVoorstel && !canBeheer) ? `<button class="btn btn-ghost btn-sm intrekken-btn">Intrekken</button>` : ""}`
      : `${dossierObj ? `<button class="btn btn-ghost btn-sm open-dossier-btn">Open dossier</button>` : ""}<button class="btn btn-ghost btn-sm copy-discord-btn">Kopieer Discord-aankondiging</button>${canBeheer ? `<button class="btn btn-ghost btn-sm edit-agenda-btn">Bewerken</button>` : ""}`;
    const row = el(`<div class="card" data-agenda-id="${item.id}" style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap">
      <div style="flex:1;min-width:240px">
        <div class="row" style="margin-bottom:6px">
          <div style="display:flex;gap:6px;align-items:center">
            <span class="chip ${AGENDA_TYPE_CHIP[item.type] || "chip-muted"}">${item.type}</span>
            ${isAdmin(session) ? `<span class="chip ${AGENDA_SCOPE_CHIP[item.scope || "beide"]}">${AGENDA_SCOPE_LABEL[item.scope || "beide"]}</span>` : ""}
          </div>
          <span class="muted" style="font-size:12px">${datumTijdHtml({ datum: item.datum, tijd: item.tijd })}</span>
        </div>
        <div style="font-weight:700">${escapeHtml(item.titel)}</div>
        ${item.omschrijving ? `<div class="muted verslag-tekst" style="margin-top:6px;font-size:13px">${renderSectieTekst(item.omschrijving)}</div>` : ""}
        <div class="hint" style="margin-top:8px">${item.organisator ? "Organisator: " + item.organisator : ""}${dossierObj ? (item.organisator ? " &middot; " : "") + "Dossier: " + dossierObj.naam : ""}</div>
        ${voorsteldoorHtml}
        ${aanwezigheidHtml}
        ${rsvpHtml}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start">${actiesHtml}</div>
    </div>`);
    const openDossierBtn = row.querySelector(".open-dossier-btn");
    if (openDossierBtn) openDossierBtn.addEventListener("click", () => go("dossiers", { dossierId: dossierObj.id, dossierTab: "overzicht" }));
    const copyBtn = row.querySelector(".copy-discord-btn");
    if (copyBtn) copyBtn.addEventListener("click", (e) => copyToClipboard(genereerAgendaDiscordMelding(item), e.target));
    const editBtn = row.querySelector(".edit-agenda-btn");
    if (editBtn) editBtn.addEventListener("click", () => openAgendaForm(item));
    const goedkeurenBtn = row.querySelector(".goedkeuren-btn");
    if (goedkeurenBtn) goedkeurenBtn.addEventListener("click", () => {
      const live = vindLeefAgendaItem(item.id);
      if (!live){ alert("Dit voorstel bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); render(); return; }
      live.status = "goedgekeurd";
      logActiviteit(session, `Agendapunt goedgekeurd: "${item.titel}"`);
      DB.save(db);
      render();
    });
    const afwijzenBtn = row.querySelector(".afwijzen-btn");
    if (afwijzenBtn) afwijzenBtn.addEventListener("click", () => {
      confirmModal(`Voorstel "${escapeHtml(item.titel)}" afwijzen en verwijderen?`, () => {
        db.agenda = (db.agenda || []).filter(x => x.id !== item.id);
        logActiviteit(session, `Agendapunt-voorstel afgewezen: "${item.titel}"`);
        DB.save(db);
        render();
      });
    });
    const intrekkenBtn = row.querySelector(".intrekken-btn");
    if (intrekkenBtn) intrekkenBtn.addEventListener("click", () => {
      confirmModal(`Je voorstel "${escapeHtml(item.titel)}" intrekken?`, () => {
        db.agenda = (db.agenda || []).filter(x => x.id !== item.id);
        logActiviteit(session, `Agendapunt-voorstel ingetrokken: "${item.titel}"`);
        DB.save(db);
        render();
      });
    });
    row.querySelectorAll(".rsvp-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const live = vindLeefAgendaItem(item.id);
        if (!live){ alert("Dit agendapunt bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); render(); return; }
        if (!live.aanwezigheid) live.aanwezigheid = {};
        const key = String(session.id);
        const status = btn.dataset.status;
        if (live.aanwezigheid[key] === status) delete live.aanwezigheid[key];
        else live.aanwezigheid[key] = status;
        DB.save(db);
        render();
      });
    });
    return row;
  };

  const wrap = el(`<div>
    <div class="row" style="margin-bottom:18px">
      <div class="section-title" style="margin:0">Agenda</div>
      ${session ? `<button class="btn btn-gold btn-sm" id="newAgendaBtn">${canBeheer ? "+ Agendapunt toevoegen" : "+ Agendapunt voorstellen"}</button>` : ""}
    </div>
    <div style="display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap">
      <div style="flex:1;min-width:280px">
        ${voorstellen.length ? `<div style="margin-bottom:22px">
          <div class="row" style="margin-bottom:10px"><span class="chip chip-gold">In afwachting van goedkeuring (${voorstellen.length})</span></div>
          <div style="display:flex;flex-direction:column;gap:10px" id="agendaVoorstellen"></div>
        </div>` : ""}
        <div style="display:flex;flex-direction:column;gap:10px" id="agendaAankomend"></div>
        ${afgelopen.length ? `<div style="margin-top:22px"><a href="#" id="toonAfgelopenAgenda" class="muted" style="font-size:12px">Toon afgelopen (${afgelopen.length})</a><div style="display:flex;flex-direction:column;gap:10px;margin-top:10px;display:none" id="agendaAfgelopen"></div></div>` : ""}
      </div>
      <div id="agendaKalenderWrap" style="flex:0 0 auto"></div>
    </div>
  </div>`);

  const kalenderWrap = wrap.querySelector("#agendaKalenderWrap");
  const tekenKalender = () => {
    kalenderWrap.innerHTML = agendaKalenderHtml(view.agendaMaand.jaar, view.agendaMaand.maand, chronologisch);
    kalenderWrap.querySelector("#agendaKalPrev").addEventListener("click", () => {
      view.agendaMaand.maand--;
      if (view.agendaMaand.maand < 0){ view.agendaMaand.maand = 11; view.agendaMaand.jaar--; }
      tekenKalender();
    });
    kalenderWrap.querySelector("#agendaKalNext").addEventListener("click", () => {
      view.agendaMaand.maand++;
      if (view.agendaMaand.maand > 11){ view.agendaMaand.maand = 0; view.agendaMaand.jaar++; }
      tekenKalender();
    });
    kalenderWrap.querySelectorAll(".agenda-kal-heeft-items").forEach(cel => {
      cel.addEventListener("click", () => {
        const dag = +cel.dataset.agendaDag;
        const treffer = chronologisch.find(it => {
          const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(it.datum || "").trim());
          return m && +m[3] === view.agendaMaand.jaar && +m[2] - 1 === view.agendaMaand.maand && +m[1] === dag;
        });
        if (!treffer) return;
        const isAfgelopen = dateSortKey(treffer.datum, treffer.tijd) < nuKey;
        if (isAfgelopen && afgelopenWrap && afgelopenWrap.style.display === "none"){
          toggleAfgelopen();
        }
        const rij = wrap.querySelector(`[data-agenda-id="${treffer.id}"]`);
        if (!rij) return;
        rij.scrollIntoView({ behavior: "smooth", block: "center" });
        rij.classList.add("agenda-highlight");
        setTimeout(() => rij.classList.remove("agenda-highlight"), 2000);
      });
    });
  };

  const newBtn = wrap.querySelector("#newAgendaBtn");
  if (newBtn) newBtn.addEventListener("click", () => openAgendaForm(null));
  const voorstellenWrap = wrap.querySelector("#agendaVoorstellen");
  if (voorstellenWrap) voorstellen.forEach(item => voorstellenWrap.appendChild(itemRow(item, "voorstel")));
  const aankomendWrap = wrap.querySelector("#agendaAankomend");
  if (!aankomend.length) aankomendWrap.appendChild(el(`<div class="muted" style="font-size:13px">Geen aankomende agendapunten.</div>`));
  aankomend.forEach(item => aankomendWrap.appendChild(itemRow(item, "aankomend")));
  const afgelopenWrap = wrap.querySelector("#agendaAfgelopen");
  let toggleAfgelopen = () => {};
  if (afgelopenWrap){
    afgelopen.forEach(item => afgelopenWrap.appendChild(itemRow(item, "afgelopen")));
    const toggle = wrap.querySelector("#toonAfgelopenAgenda");
    toggleAfgelopen = () => {
      const zichtbaar = afgelopenWrap.style.display !== "none";
      afgelopenWrap.style.display = zichtbaar ? "none" : "flex";
      toggle.textContent = zichtbaar ? `Toon afgelopen (${afgelopen.length})` : "Verberg afgelopen";
    };
    toggle.addEventListener("click", (e) => { e.preventDefault(); toggleAfgelopen(); });
  }
  tekenKalender();
  return wrap;
}
function openAgendaForm(item){
  const isNew = !item;
  const agendaId = item ? item.id : null;
  const session = getSession();
  // AE-integratie: een nieuw agendapunt staat standaard enkel open voor de eigen eenheid van de
  // opsteller; "LRD en AE" moet bewust gekozen worden voor een gezamenlijk punt.
  const obj = item || { id: null, type: "Operatie", titel: "", datum: "", tijd: "", omschrijving: "", organisator: "", dossierId: null, scope: eenhedenVan(session)[0] || "recherche" };
  const canBeheer = magAgendaBeheren(session);
  // Een gewoon lid dat een nieuw agendapunt aanmaakt, dient het in als voorstel (status
  // "voorgesteld"); leiding/hoofdrechercheur/admin maakt het rechtstreeks aan als goedgekeurd.
  // Bewerken van een bestaand agendapunt (ook een voorstel) kan enkel door leiding e.a. en
  // verandert de goedkeuringsstatus zelf niet.
  // Enkel dossiers van de eenhe(i)d(en) die deze sessie ook effectief mag zien koppelen -- net als
  // in de Dossiers-lijst zelf bestaat een dossier van de andere eenheid voor een gewoon lid niet.
  const zichtbareEenhedenVoorDossierKoppeling = zichtbareEenhedenVoor(session);
  const dossierOpties = db.dossiers
    .filter(d => zichtbareEenhedenVoorDossierKoppeling.includes(d.eenheid || "recherche") || d.id === obj.dossierId)
    .slice().sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
  openModal(`
    <div class="modal-head"><h2>${isNew ? (canBeheer ? "Agendapunt toevoegen" : "Agendapunt voorstellen") : "Agendapunt bewerken"}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Type</label>
      <select id="fType">${AGENDA_TYPES.map(t => `<option value="${t}" ${obj.type === t ? "selected" : ""}>${t}</option>`).join("")}</select>
    </div>
    <div class="field"><label>Titel</label><input id="fTitel" value="${escapeHtml(obj.titel)}"></div>
    <div class="field"><label>Zichtbaar voor</label>
      <select id="fScope">${AGENDA_SCOPE_OPTIES.map(o => `<option value="${o.key}" ${(obj.scope || "recherche") === o.key ? "selected" : ""}>${o.label}</option>`).join("")}</select>
    </div>
    <div class="row2">
      <div class="field"><label>Datum</label><input class="mono" id="fDatum" value="${obj.datum}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
      <div class="field"><label>Tijdstip</label><input class="mono" id="fTijd" value="${obj.tijd}" placeholder="UU:MM" maxlength="5"></div>
    </div>
    <div class="field"><label>Omschrijving (optioneel)</label>
      <div class="quill-fOmschrijving"></div>
      <textarea id="fOmschrijving" rows="4" style="resize:vertical">${escapeHtml(obj.omschrijving)}</textarea>
    </div>
    <div class="field"><label>Organisator (optioneel)</label><input id="fOrganisator" value="${obj.organisator}"></div>
    <div class="field"><label>Gekoppeld dossier (optioneel)</label>
      <select id="fDossier">
        <option value="">&mdash; geen &mdash;</option>
        ${dossierOpties.map(d => `<option value="${d.id}" ${obj.dossierId === d.id ? "selected" : ""}>${escapeHtml(d.naam)}</option>`).join("")}
      </select>
    </div>
    <div style="display:flex;gap:10px;margin-top:10px">
      <button class="btn btn-gold" id="saveAgenda">${isNew && !canBeheer ? "Voorstel indienen" : "Opslaan"}</button>
      ${!isNew ? `<button class="btn btn-danger" id="deleteAgenda">Agendapunt verwijderen</button>` : ""}
    </div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  document.getElementById("fDatum").addEventListener("input", (e) => { e.target.value = fmtDateInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, datumIsGeldig); });
  document.getElementById("fTijd").addEventListener("input", (e) => { e.target.value = fmtTimeInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, tijdIsGeldig); });
  wireVeldQuillEditor(document.getElementById("modal-root"), ".quill-fOmschrijving", "#fOmschrijving");
  document.getElementById("saveAgenda").addEventListener("click", () => {
    const titel = document.getElementById("fTitel").value.trim();
    if (!titel){ alert("Vul een titel in."); return; }
    const type = document.getElementById("fType").value;
    const datum = document.getElementById("fDatum").value.trim();
    const tijd = document.getElementById("fTijd").value.trim();
    if (!datumIsGeldig(datum)){ alert("De datum is niet geldig (DD/MM/JJJJ)."); return; }
    if (!tijdIsGeldig(tijd)){ alert("Het tijdstip is niet geldig (UU:MM)."); return; }
    const omschrijving = sectieTekstTrim(document.getElementById("fOmschrijving").value);
    const organisator = document.getElementById("fOrganisator").value.trim();
    const dossierId = document.getElementById("fDossier").value || null;
    const scope = document.getElementById("fScope").value;
    if (isNew){
      if (!db.agenda) db.agenda = [];
      const status = canBeheer ? "goedgekeurd" : "voorgesteld";
      db.agenda.push({ id: genereerAgendaId(), type, titel, datum, tijd, omschrijving, organisator, dossierId, scope, status, aanwezigheid: {}, aangemaaktDoor: session.naam, aangemaaktOp: nuAlsDatum() });
      logActiviteit(session, status === "goedgekeurd" ? `Agendapunt aangemaakt: "${titel}"` : `Agendapunt voorgesteld: "${titel}"`);
    } else {
      const live = vindLeefAgendaItem(agendaId);
      if (!live){ alert("Dit agendapunt bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      live.type = type; live.titel = titel; live.datum = datum; live.tijd = tijd;
      live.omschrijving = omschrijving; live.organisator = organisator; live.dossierId = dossierId; live.scope = scope;
      logActiviteit(session, `Agendapunt bewerkt: "${titel}"`);
    }
    DB.save(db);
    closeModal();
    go("agenda");
  });
  if (!isNew){
    document.getElementById("deleteAgenda").addEventListener("click", () => {
      confirmModal(`Agendapunt "${escapeHtml(obj.titel)}" verwijderen?`, () => {
        db.agenda = (db.agenda || []).filter(x => x.id !== agendaId);
        logActiviteit(session, `Agendapunt verwijderd: "${obj.titel}"`);
        DB.save(db);
        closeModal();
        go("agenda");
      });
    });
  }
}

/* ---------------- Mededelingen (zie renderOverOns) ---------------- */
// Lijstje met mededelingen voor de startpagina: enkel zichtbaar voor een aangemelde sessie (zie
// renderOverOns, waar dit de "Twee diensten, één platform"-structuur vervangt — die hoeft niet
// telkens opnieuw getoond aan wie al aangemeld is). Zichtbaarheid per mededeling volgt dezelfde
// scope-logica (LRD/AE/beide) als een agendapunt; vandaar het hergebruik van agendaZichtbaarVoor.
function mededelingenSectieHtml(session){
  const zichtbare = (db.mededelingen || [])
    .filter(item => agendaZichtbaarVoor(session, item))
    .slice()
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const wrap = el(`<div></div>`);
  if (!zichtbare.length){
    wrap.appendChild(el(`<div class="card muted" style="font-size:13px">Nog geen mededelingen.</div>`));
  } else {
    zichtbare.forEach(item => wrap.appendChild(mededelingRowHtml(item, session)));
  }
  return wrap;
}
// Eén mededeling-kaart: titel, auteur/datum (en, enkel voor admin, de zichtbaarheids-scope net als
// bij een agendapunt), de opgemaakte tekst zelf, en &mdash; indien gekoppeld &mdash; een knop die
// rechtstreeks naar en met highlight op het bijhorende agendapunt springt (zelfde deep-link-
// patroon als een Discord-aankondiging, zie pasPendingDeepLinkToe).
function mededelingRowHtml(item, session){
  const canBeheer = magMededelingenBeheren(session);
  const gekoppeld = item.gekoppeldAgendaId ? vindLeefAgendaItem(item.gekoppeldAgendaId) : null;
  const row = el(`<div class="card" style="margin-bottom:10px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="flex:1;min-width:220px">
        <div style="font-weight:700;font-size:15px">${escapeHtml(item.titel)}</div>
        <div class="hint" style="margin-top:4px">${item.auteur}${item.aangemaaktOp ? " &middot; " + item.aangemaaktOp : ""}${isAdmin(session) ? ` &middot; <span class="chip ${AGENDA_SCOPE_CHIP[item.scope || "beide"]}">${AGENDA_SCOPE_LABEL[item.scope || "beide"]}</span>` : ""}</div>
      </div>
      ${canBeheer ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm edit-mededeling-btn">Bewerken</button><button class="btn btn-ghost btn-sm delete-mededeling-btn">Verwijderen</button></div>` : ""}
    </div>
    ${item.tekst ? `<div class="muted verslag-tekst" style="margin-top:10px;font-size:13px">${renderSectieTekst(item.tekst)}</div>` : ""}
    ${gekoppeld ? `<div style="margin-top:10px"><button class="btn btn-ghost btn-sm open-agendapunt-btn">Bekijk agendapunt: ${escapeHtml(gekoppeld.titel)} &rarr;</button></div>` : ""}
  </div>`);
  const editBtn = row.querySelector(".edit-mededeling-btn");
  if (editBtn) editBtn.addEventListener("click", () => openMededelingForm(item));
  const deleteBtn = row.querySelector(".delete-mededeling-btn");
  if (deleteBtn) deleteBtn.addEventListener("click", () => {
    confirmModal(`Mededeling "${escapeHtml(item.titel)}" verwijderen?`, () => {
      db.mededelingen = (db.mededelingen || []).filter(x => x.id !== item.id);
      logActiviteit(session, `Mededeling verwijderd: "${item.titel}"`);
      DB.save(db);
      render();
    });
  });
  const openAgendapuntBtn = row.querySelector(".open-agendapunt-btn");
  if (openAgendapuntBtn) openAgendapuntBtn.addEventListener("click", () => {
    pendingDeepLink = { agendaId: item.gekoppeldAgendaId };
    pasPendingDeepLinkToe(session);
  });
  return row;
}
// Aanmaak-/bewerkformulier voor een mededeling &mdash; zelfde opzet als openAgendaForm, maar zonder
// datum/tijd/aanwezigheid: een mededeling is geen moment, enkel een bericht. Het optionele
// agendapunt waaraan gekoppeld kan worden, is beperkt tot agendapunten die deze sessie ook
// effectief mag zien (zelfde scope-redenering als bij het koppelen van een dossier in
// openAgendaForm).
function openMededelingForm(item){
  const isNew = !item;
  const mededelingId = item ? item.id : null;
  const session = getSession();
  const obj = item || { id: null, titel: "", tekst: "", scope: eenhedenVan(session)[0] || "recherche", gekoppeldAgendaId: null };
  const zichtbareEenhedenVoorKoppeling = zichtbareEenhedenVoor(session);
  const agendaOpties = (db.agenda || [])
    .filter(a => zichtbareEenhedenVoorKoppeling.includes(a.scope || "beide") || (a.scope || "beide") === "beide" || a.id === obj.gekoppeldAgendaId)
    .slice()
    .sort((a, b) => dateSortKey(a.datum, a.tijd) - dateSortKey(b.datum, b.tijd));
  openModal(`
    <div class="modal-head"><h2>${isNew ? "Mededeling plaatsen" : "Mededeling bewerken"}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Titel</label><input id="fMedTitel" value="${escapeHtml(obj.titel)}"></div>
    <div class="field"><label>Tekst</label>
      <div class="quill-fMedTekst"></div>
      <textarea id="fMedTekst" rows="5" style="resize:vertical">${escapeHtml(obj.tekst)}</textarea>
    </div>
    <div class="field"><label>Zichtbaar voor</label>
      <select id="fMedScope">${AGENDA_SCOPE_OPTIES.map(o => `<option value="${o.key}" ${(obj.scope || "recherche") === o.key ? "selected" : ""}>${o.label}</option>`).join("")}</select>
    </div>
    <div class="field"><label>Koppel aan agendapunt (optioneel)</label>
      <select id="fMedAgenda">
        <option value="">&mdash; geen &mdash;</option>
        ${agendaOpties.map(a => `<option value="${a.id}" ${obj.gekoppeldAgendaId === a.id ? "selected" : ""}>${escapeHtml(a.titel)} (${a.datum})</option>`).join("")}
      </select>
    </div>
    <div style="display:flex;gap:10px;margin-top:10px">
      <button class="btn btn-gold" id="saveMededeling">Opslaan</button>
      ${!isNew ? `<button class="btn btn-danger" id="deleteMededeling">Mededeling verwijderen</button>` : ""}
    </div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  wireVeldQuillEditor(document.getElementById("modal-root"), ".quill-fMedTekst", "#fMedTekst");
  document.getElementById("saveMededeling").addEventListener("click", () => {
    const titel = document.getElementById("fMedTitel").value.trim();
    if (!titel){ alert("Vul een titel in."); return; }
    const tekst = sectieTekstTrim(document.getElementById("fMedTekst").value);
    const scope = document.getElementById("fMedScope").value;
    const gekoppeldAgendaId = document.getElementById("fMedAgenda").value || null;
    if (isNew){
      if (!db.mededelingen) db.mededelingen = [];
      db.mededelingen.push({ id: genereerMededelingId(), titel, tekst, scope, gekoppeldAgendaId, auteur: session.naam, aangemaaktOp: nuAlsDatum(), ts: Date.now() });
      logActiviteit(session, `Mededeling geplaatst: "${titel}"`);
    } else {
      const live = vindLeefMededeling(mededelingId);
      if (!live){ alert("Deze mededeling bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      live.titel = titel; live.tekst = tekst; live.scope = scope; live.gekoppeldAgendaId = gekoppeldAgendaId;
      logActiviteit(session, `Mededeling bewerkt: "${titel}"`);
    }
    DB.save(db);
    closeModal();
    go("home");
  });
  if (!isNew){
    document.getElementById("deleteMededeling").addEventListener("click", () => {
      confirmModal(`Mededeling "${escapeHtml(obj.titel)}" verwijderen?`, () => {
        db.mededelingen = (db.mededelingen || []).filter(x => x.id !== mededelingId);
        logActiviteit(session, `Mededeling verwijderd: "${obj.titel}"`);
        DB.save(db);
        closeModal();
        go("home");
      });
    });
  }
}
// "Meldingen"-tab: bijstandsaanvragen die de recherche heeft doorgestuurd naar AE. Boven de
// openstaande aanvragen (met Accepteren/Afwijzen voor AE-leiding), eronder een ingeklapt overzicht
// van al behandelde aanvragen als geheugensteun.
function renderMeldingen(session){
  const magBeslissen = magBijstandsmeldingenBeslissen(session);
  const openstaand = openstaandeBijstandsmeldingen();
  const behandeld = behandeldeBijstandsmeldingen();
  const meldingKaartHtml = ({ doc, dossierObj }, toonActies) => `
    <div class="card" style="margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
            <span style="font-weight:700;font-size:13px">${escapeHtml(dossierObj.naam)}</span>
            ${aeStatusChipHtml(doc)}
          </div>
          <div class="muted" style="font-size:12px">${doc.reden ? (doc.reden.length > 180 ? doc.reden.slice(0, 180) + "&hellip;" : doc.reden) : "&mdash;"}</div>
          <div class="muted" style="font-size:11px;margin-top:4px">${doc.auteur || ""} &middot; verstuurd ${doc.verstuurdOp || doc.datum || ""}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-ghost btn-sm bekijk-melding-btn" data-dossier="${dossierObj.id}" data-doc="${doc.id}">Bekijk volledige aanvraag</button>
          ${toonActies && magBeslissen ? `
            <button class="btn btn-gold btn-sm accept-melding-btn" data-dossier="${dossierObj.id}" data-doc="${doc.id}">Accepteren</button>
            <button class="btn btn-danger btn-sm weiger-melding-btn" data-dossier="${dossierObj.id}" data-doc="${doc.id}">Afwijzen</button>
          ` : ""}
        </div>
      </div>
    </div>`;
  const wrap = el(`<div>
    <div class="section-title" style="margin-bottom:16px">Meldingen &mdash; bijstandsaanvragen van de Recherche</div>
    ${openstaand.length ? openstaand.map(x => meldingKaartHtml(x, true)).join("") : `<div class="muted" style="font-size:13px;margin-bottom:20px">Geen openstaande bijstandsaanvragen.</div>`}
    ${behandeld.length ? `
      <div style="margin-top:28px">
        <button class="btn btn-ghost btn-sm" id="toonBehandeldBtn">Eerder behandeld tonen (${behandeld.length})</button>
        <div id="behandeldWrap" style="display:none;margin-top:14px">${behandeld.map(x => meldingKaartHtml(x, false)).join("")}</div>
      </div>` : ""}
  </div>`);
  wrap.querySelectorAll(".bekijk-melding-btn").forEach(btn => btn.addEventListener("click", () => {
    const dObj = db.dossiers.find(x => x.id === btn.dataset.dossier);
    const docObj = dObj && (dObj.documenten || []).find(x => x.id === btn.dataset.doc);
    if (dObj && docObj) openDocDetail(docObj, dObj, session);
  }));
  wrap.querySelectorAll(".accept-melding-btn").forEach(btn => btn.addEventListener("click", () => {
    const dObj = db.dossiers.find(x => x.id === btn.dataset.dossier);
    const docObj = dObj && (dObj.documenten || []).find(x => x.id === btn.dataset.doc);
    if (!dObj || !docObj) return;
    confirmModal(`Deze bijstandsaanvraag accepteren? Er wordt een AE-dossier "${escapeHtml(dObj.naam)}" aangemaakt (of hergebruikt als dat al bestaat).`, () => {
      accepteerBijstandsaanvraag(docObj, dObj, session);
    }, "Accepteren", "positief");
  }));
  wrap.querySelectorAll(".weiger-melding-btn").forEach(btn => btn.addEventListener("click", () => {
    const dObj = db.dossiers.find(x => x.id === btn.dataset.dossier);
    const docObj = dObj && (dObj.documenten || []).find(x => x.id === btn.dataset.doc);
    if (!dObj || !docObj) return;
    confirmModal("Deze bijstandsaanvraag afwijzen? De recherche ziet de status dan als \"Afgewezen\".", () => {
      weigerBijstandsaanvraag(docObj, dObj, session);
    }, "Afwijzen");
  }));
  const toonBehandeldBtn = wrap.querySelector("#toonBehandeldBtn");
  if (toonBehandeldBtn) toonBehandeldBtn.addEventListener("click", () => {
    const w = wrap.querySelector("#behandeldWrap");
    const tonen = w.style.display === "none";
    w.style.display = tonen ? "block" : "none";
    toonBehandeldBtn.textContent = (tonen ? "Eerder behandeld verbergen" : `Eerder behandeld tonen (${behandeld.length})`);
  });
  return wrap;
}
// Korte uitleg getoond op een vergrendeld tegeltje, zodat meteen duidelijk is waarom het (nog)
// niet klikbaar is &mdash; geldt zowel voor een specialisatie als (sinds de kandidatenbeheer-vereiste
// hiervoor) de basisopleiding zelf.
function rechercheRubriekVereisteLabel(r){
  if (r.type === "specialisatie" || r.type === "basis" || r.type === "custom") return `Vereist kandidaatstatus (toegekend door Leiding)`;
  return "";
}
// Mag deze sessie kandidaatstatussen toekennen/intrekken en examens/praktijk/toekenningen van de
// Recherche (LRD) beheren? Kortere naam voor magOpleidingenBeherenGroep(session, "recherche"),
// gebruikt op alle plekken die altijd over de Recherche gaan.
function magOpleidingenBeheren(session){
  return magOpleidingenBeherenGroep(session, "recherche");
}
// Handleiding van een rubriek bewerken (Leiding-only) &mdash; zelfde opbouw als een Algemeen
// verslag: herhaalbare secties met optionele kop, opgemaakte tekst (opmaaktoolbar) en foto's,
// zodat een handleiding net als een verslag uit meerdere getitelde alinea's met illustraties kan
// bestaan in plaats van één ongestructureerd tekstblok.
function openHandleidingEditForm(rubriek, session){
  pendingVerwijderdeFotoIds = [];
  const bestaande = (db.opleidingHandleidingen[rubriek.key] || {}).secties || [];
  const state = {
    // "open" is pure, niet-opgeslagen UI-state (zie save-handler/opslagPayload onderaan, die enkel
    // kop/tekst/fotos uit elke sectie leest): bij meerdere bestaande secties staat enkel de eerste
    // open, zodat een lange handleiding (bv. 15 hoofdstukken) niet in één keer volledig uitgeklapt
    // verschijnt.
    secties: bestaande.length
      ? bestaande.map((s, i) => ({ kop: s.kop || "", tekst: s.tekst || "", fotos: (s.fotos || []).slice(), open: bestaande.length === 1 || i === 0 }))
      : [{ kop: "", tekst: "", fotos: [], open: true }],
    // Eveneens pure UI-state (niet opgeslagen): welke kolom zichtbaar is op een smal scherm, waar
    // de twee kolommen niet naast elkaar passen (zie .handleiding-editor-layout in style.css).
    modus: "bewerken"
  };
  openModal(`<div id="handleidingFormBody"></div>`, true);
  const modalBody = document.getElementById("handleidingFormBody");

  // Bouwt enkel de payload die ook effectief opgeslagen wordt (zelfde filter/opbouw als de
  // Opslaan-knop hieronder) &mdash; gedeeld tussen de echte save-handler en de stille autosave.
  function opslagSecties(){
    return state.secties.map(s => ({ kop: s.kop.trim(), tekst: sectieTekstTrim(s.tekst), fotos: s.fotos || [] })).filter(s => s.kop || s.tekst || s.fotos.length);
  }

  // Stille autosave: schrijft de huidige stand weg zonder de modal te sluiten of de volledige
  // pagina te her-renderen (dat zou de live Quill-editors vernietigen tijdens het typen). Gedebounced
  // zodat niet elke toetsaanslag meteen een save-transactie triggert.
  let autosaveTimer = null;
  function planAutosave(){
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      db.opleidingHandleidingen[rubriek.key] = { secties: opslagSecties() };
      flushPendingVerwijderdeFotoIds();
      DB.save(db);
    }, 1200);
  }

  // Werkt enkel de "Voorbeeld"-kolom bij (zelfde opbouw als de echte, read-only handleidingweergave
  // &mdash; zie db.opleidingHandleidingen-render bij de "handleiding"-subtab), zonder render_() (en
  // dus zonder de bewerk-kolom/Quill-editors) aan te raken.
  function renderVoorbeeld(){
    const voorbeeldWrap = modalBody.querySelector("#handleidingVoorbeeld");
    if (!voorbeeldWrap) return;
    const secties = opslagSecties();
    voorbeeldWrap.innerHTML = secties.length ? secties.map(s => `
      <div class="handleiding-sectie">
        ${s.kop ? `<div class="handleiding-sectie-kop">${escapeHtml(s.kop)}</div>` : ""}
        <div class="verslag-tekst">${renderSectieTekst(s.tekst)}</div>
        ${fotosGalerijHtml(s.fotos, "margin-top:14px")}
      </div>
    `).join("") : `<div class="muted" style="font-size:13px">Nog geen handleiding ingevuld.</div>`;
    wireFotosGalerij(voorbeeldWrap);
  }

  function wijzigingVerwerkt(){
    renderVoorbeeld();
    planAutosave();
  }

  function render_(){
    const sectiesHtml = state.secties.map((s, i) => `
      <div class="locblock${s.open ? " is-open" : ""}" data-i="${i}">
        <div class="sec-header" data-i="${i}">
          <span class="sec-toggle-icon">&#9656;</span>
          <div class="hint" style="text-transform:uppercase;font-weight:700;flex:1">Sectie ${i + 1}${!s.open && s.kop ? " &mdash; " + escapeHtml(s.kop) : ""}</div>
          <span class="sec-move-btn sec-move-up${i === 0 ? " is-disabled" : ""}" data-i="${i}" title="Naar boven">&#8593;</span>
          <span class="sec-move-btn sec-move-down${i === state.secties.length - 1 ? " is-disabled" : ""}" data-i="${i}" title="Naar onder">&#8595;</span>
          ${state.secties.length > 1 ? `<span class="loc-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600">Verwijderen</span>` : ""}
        </div>
        ${s.open ? `
        <div class="field"><label>Titel (optioneel)</label><input class="sec-kop" data-i="${i}" value="${escapeHtml(s.kop)}"></div>
        <div class="field"><label>Tekst</label>
          <div class="sec-quill" data-i="${i}"></div>
          <textarea class="sec-tekst sec-tekst-fallback" data-i="${i}" rows="6" style="resize:vertical;display:none">${escapeHtml(s.tekst)}</textarea>
        </div>
        <div class="field"><label>Foto's (optioneel)</label>
          <div class="sec-fotos-wrap" data-i="${i}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
        </div>` : ""}
      </div>
    `).join("");
    modalBody.innerHTML = `
      <div class="modal-head"><h2>Handleiding bewerken &mdash; ${escapeHtml(rubriek.titel)}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="handleiding-editor-toggle">
        <button type="button" class="btn btn-ghost btn-sm${state.modus === "bewerken" ? " is-actief" : ""}" id="modusBewerkenBtn">Bewerken</button>
        <button type="button" class="btn btn-ghost btn-sm${state.modus === "voorbeeld" ? " is-actief" : ""}" id="modusVoorbeeldBtn">Voorbeeld</button>
      </div>
      <div class="handleiding-editor-layout handleiding-editor-toon-${state.modus}">
        <div class="handleiding-editor-col-bewerken">
          ${state.secties.length > 1 ? `
          <div class="row" style="margin-bottom:10px">
            <div></div>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn btn-ghost btn-sm" id="allesOpenBtn">Alles openen</button>
              <button type="button" class="btn btn-ghost btn-sm" id="allesDichtBtn">Alles sluiten</button>
            </div>
          </div>` : ""}
          <div id="sectiesWrap">${sectiesHtml}</div>
          <button class="btn btn-ghost btn-sm" id="addSecBtn" style="margin:8px 0 18px">+ Sectie toevoegen</button>
          <button class="btn btn-gold" id="saveHandleiding" style="width:100%;justify-content:center">Opslaan</button>
        </div>
        <div class="handleiding-editor-col-voorbeeld">
          <div class="hint" style="text-transform:uppercase;font-weight:700;margin-bottom:10px">Voorbeeld</div>
          <div id="handleidingVoorbeeld"></div>
        </div>
      </div>
    `;
    wireEvents();
    renderVoorbeeld();
  }

  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    modalBody.querySelector("#modusBewerkenBtn").addEventListener("click", () => { state.modus = "bewerken"; render_(); });
    modalBody.querySelector("#modusVoorbeeldBtn").addEventListener("click", () => { state.modus = "voorbeeld"; render_(); });
    modalBody.querySelectorAll(".sec-header").forEach(h => h.addEventListener("click", () => {
      const i = +h.dataset.i;
      const wasOpen = state.secties[i].open;
      state.secties.forEach(s => s.open = false);
      state.secties[i].open = !wasOpen;
      render_();
    }));
    const allesOpenBtn = modalBody.querySelector("#allesOpenBtn");
    if (allesOpenBtn) allesOpenBtn.addEventListener("click", () => { state.secties.forEach(s => s.open = true); render_(); });
    const allesDichtBtn = modalBody.querySelector("#allesDichtBtn");
    if (allesDichtBtn) allesDichtBtn.addEventListener("click", () => { state.secties.forEach(s => s.open = false); render_(); });
    modalBody.querySelectorAll(".sec-move-up").forEach(btn => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = +btn.dataset.i;
      if (i === 0) return;
      [state.secties[i - 1], state.secties[i]] = [state.secties[i], state.secties[i - 1]];
      render_();
    }));
    modalBody.querySelectorAll(".sec-move-down").forEach(btn => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = +btn.dataset.i;
      if (i === state.secties.length - 1) return;
      [state.secties[i + 1], state.secties[i]] = [state.secties[i], state.secties[i + 1]];
      render_();
    }));
    modalBody.querySelectorAll(".sec-kop").forEach(inp => inp.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].kop = e.target.value; wijzigingVerwerkt(); }));
    const quillWrap = modalBody.querySelector(".sec-quill");
    if (quillWrap){
      const qi = +quillWrap.dataset.i;
      const gewired = wireSectieQuillEditor(quillWrap, state.secties[qi].tekst, (html) => { state.secties[qi].tekst = html; wijzigingVerwerkt(); });
      if (!gewired){
        quillWrap.style.display = "none";
        const fallback = modalBody.querySelector(".sec-tekst-fallback");
        if (fallback){
          fallback.style.display = "";
          fallback.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].tekst = e.target.value; wijzigingVerwerkt(); });
          wireOpmaakToolbars(modalBody, ".sec-tekst-fallback");
        }
      }
    }
    modalBody.querySelectorAll(".sec-fotos-wrap").forEach(wrap => maakFotoWidget(wrap, state.secties[+wrap.dataset.i].fotos, session, wijzigingVerwerkt));
    modalBody.querySelectorAll(".loc-remove").forEach(btn => btn.addEventListener("click", (e) => { e.stopPropagation(); state.secties.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addSecBtn").addEventListener("click", () => {
      state.secties.forEach(s => s.open = false);
      state.secties.push({ kop: "", tekst: "", fotos: [], open: true });
      render_();
    });
    modalBody.querySelector("#saveHandleiding").addEventListener("click", () => {
      clearTimeout(autosaveTimer);
      db.opleidingHandleidingen[rubriek.key] = { secties: opslagSecties() };
      flushPendingVerwijderdeFotoIds();
      closeModal();
      DB.save(db);
      render();
    });
  }

  render_();
}
// Kandidaten voor een rubriek beheren (Leiding-only): lijst van Recherche-leden die de rubriek nog
// niet behaald hebben, met een aanvinkbare kandidaatstatus per lid. Werkt zowel voor een
// specialisatie (OBN/CSI/GO, kandidaatSpecialisaties-array) als voor de basisopleiding zelf
// (kandidaatBasis-vlag) &mdash; bij de basisopleiding komen enkel leden met de rol "Rechercheur in
// opleiding" in aanmerking (wie al "Rechercheur" of hoger is, heeft de basis per definitie al
// behaald en hoeft dus geen kandidaat meer te zijn).
function renderKandidatenBeheer(rubriek){
  const isBasis = rubriek.type === "basis";
  const isSpecialisatie = rubriek.type === "specialisatie";
  const groep = groepVanRubriek(rubriek);
  const leden = zichtbareLedenVanEenheid(eenheidVanGroep(groep)).filter(m => {
    const t = toewijzingVoorGroep(m, groep);
    if (!t) return false;
    if (isBasis) return t.rol === "opleiding";
    if (isSpecialisatie){
      if ((t.specialisaties || []).includes(rubriek.specialisatie)) return false;
      return true;
    }
    // custom: wie de opleiding nog niet (effectief) voltooid heeft.
    return !opleidingRecord(m, rubriek.key).toegekendOp;
  });
  const geenLedenTekst = isBasis
    ? "Geen leden beschikbaar (niemand heeft momenteel de rol “Rechercheur in opleiding”)."
    : isSpecialisatie
    ? (gearchiveerd ? "Deze opleiding is gearchiveerd — geen nieuwe kandidaten mogelijk." : "Geen leden beschikbaar (iedereen heeft deze specialisatie al, of er zijn geen leden in deze groep).")
    : "Geen leden beschikbaar (iedereen heeft deze opleiding al voltooid, of er zijn geen leden in deze groep).";
  const wrap = el(`
    <div class="card" style="margin-bottom:20px">
      <div class="section-title" style="margin-bottom:10px">Kandidaten beheren</div>
      ${leden.length ? leden.map(m => {
        const t = toewijzingVoorGroep(m, groep);
        const isKandidaat = isBasis ? !!t.kandidaatBasis : isSpecialisatie ? (t.kandidaatSpecialisaties || []).includes(rubriek.specialisatie) : (t.kandidaatCustom || []).includes(rubriek.key);
        return `<label style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:13px;font-weight:400;text-transform:none;letter-spacing:0">
          <input type="checkbox" class="kandidaatCheck" data-member-id="${m.id}" ${isKandidaat ? "checked" : ""}> ${escapeHtml(m.naam)}
        </label>`;
      }).join("") : `<div class="muted" style="font-size:13px">${geenLedenTekst}</div>`}
    </div>
  `);
  wrap.querySelectorAll(".kandidaatCheck").forEach(cb => {
    cb.addEventListener("change", () => {
      const memberId = Number(cb.dataset.memberId);
      const m = db.members.find(x => x.id === memberId);
      const t = m && toewijzingVoorGroep(m, groep);
      if (!t) return;
      if (isBasis){
        t.kandidaatBasis = cb.checked;
        logActiviteit(getSession(), cb.checked ? `${m.naam} aangeduid als kandidaat ${rubriek.titel}` : `Kandidaatstatus ${rubriek.titel} ingetrokken voor ${m.naam}`);
      } else if (isSpecialisatie){
        if (!Array.isArray(t.kandidaatSpecialisaties)) t.kandidaatSpecialisaties = [];
        if (cb.checked){
          if (!t.kandidaatSpecialisaties.includes(rubriek.specialisatie)) t.kandidaatSpecialisaties.push(rubriek.specialisatie);
          logActiviteit(getSession(), `${m.naam} aangeduid als kandidaat ${rubriek.titel}`);
        } else {
          t.kandidaatSpecialisaties = t.kandidaatSpecialisaties.filter(s => s !== rubriek.specialisatie);
          logActiviteit(getSession(), `Kandidaatstatus ${rubriek.titel} ingetrokken voor ${m.naam}`);
        }
      } else {
        if (!Array.isArray(t.kandidaatCustom)) t.kandidaatCustom = [];
        if (cb.checked){
          if (!t.kandidaatCustom.includes(rubriek.key)) t.kandidaatCustom.push(rubriek.key);
          logActiviteit(getSession(), `${m.naam} aangeduid als kandidaat ${rubriek.titel}`);
        } else {
          t.kandidaatCustom = t.kandidaatCustom.filter(k => k !== rubriek.key);
          logActiviteit(getSession(), `Kandidaatstatus ${rubriek.titel} ingetrokken voor ${m.naam}`);
        }
      }
      DB.save(db);
      render();
    });
  });
  return wrap;
}
// Vraag toevoegen/bewerken (Leiding-only): tekst + 4 opties + welke optie het juiste antwoord is.
function openExamenVraagForm(rubriek, vraagId){
  const bestaande = vraagId ? (db.examenVragen[rubriek.key] || []).find(v => v.id === vraagId) : null;
  const opties = bestaande ? bestaande.opties.slice() : ["", "", "", ""];
  openModal(`
    <div class="modal-head"><h2>${bestaande ? "Vraag bewerken" : "Vraag toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Vraag</label><textarea id="fVraag" rows="2">${bestaande ? escapeHtml(bestaande.vraag) : ""}</textarea></div>
    ${opties.map((o, i) => `
      <div class="field" style="display:flex;gap:8px;align-items:center">
        <input type="radio" name="juisteOptie" value="${i}" ${bestaande && bestaande.juisteIndex === i ? "checked" : ""} style="flex:0 0 auto">
        <input class="optieInput" data-i="${i}" value="${escapeHtml(o)}" placeholder="Optie ${i + 1}" style="flex:1">
      </div>
    `).join("")}
    <div class="hint" style="margin-bottom:12px">Duid met de radioknop aan welke optie het juiste antwoord is.</div>
    <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveVraag">Opslaan</button></div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  document.getElementById("saveVraag").addEventListener("click", () => {
    const vraagTekst = document.getElementById("fVraag").value.trim();
    const nieuweOpties = Array.from(document.querySelectorAll(".optieInput")).map(i => i.value.trim());
    const juisteRadio = document.querySelector('input[name="juisteOptie"]:checked');
    if (!vraagTekst || nieuweOpties.some(o => !o) || !juisteRadio){
      alert("Vul de vraag, alle 4 de opties in en duid het juiste antwoord aan.");
      return;
    }
    if (!db.examenVragen[rubriek.key]) db.examenVragen[rubriek.key] = [];
    if (bestaande){
      bestaande.vraag = vraagTekst; bestaande.opties = nieuweOpties; bestaande.juisteIndex = Number(juisteRadio.value);
    } else {
      db.examenVragen[rubriek.key].push({ id: "vr" + Date.now() + Math.floor(Math.random() * 1000), vraag: vraagTekst, opties: nieuweOpties, juisteIndex: Number(juisteRadio.value) });
    }
    closeModal();
    DB.save(db);
    render();
  });
}
// Examenvragenbeheer + instellingen voor een specialisatierubriek (Leiding-only).
// Lijst van nog niet verwerkte (ingediende, maar nog niet door Leiding bevestigde) examenpogingen
// voor deze ene rubriek &mdash; bovenaan het beheerscherm, zodat Leiding meteen ziet wie er wacht.
// Vink/kruis vóór een antwoordoptie (juist/fout, zie hieronder en renderExamenVragenBeheer) — SVG
// i.p.v. de vorige &#10003;/&#10007;-tekentjes, zelfde lijnstijl als de rest van de app. Neemt de
// tekstkleur van het omringende element over (stroke="currentColor").
const CHECK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" width="12" height="12" style="vertical-align:-1px;margin-right:3px" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
const CROSS_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" width="12" height="12" style="vertical-align:-1px;margin-right:3px" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
function renderOpenstaandeExamens(rubriek){
  const groep = groepVanRubriek(rubriek);
  const openstaande = zichtbareLedenVanEenheid(eenheidVanGroep(groep)).filter(m => toewijzingVoorGroep(m, groep)).flatMap(m =>
    opleidingRecord(m, rubriek.key).pogingen
      .filter(p => !p.gecontroleerdOp)
      .map(p => ({ member: m, poging: p }))
  );
  if (!openstaande.length) return el(`<div></div>`);
  const wrap = el(`
    <div class="card" style="margin-bottom:16px;border-color:var(--gold)">
      <div class="section-title" style="margin-bottom:10px">Openstaande examens (${openstaande.length})</div>
      <div id="openstaandeLijst" style="display:flex;flex-direction:column;gap:8px"></div>
    </div>
  `);
  const lijst = wrap.querySelector("#openstaandeLijst");
  openstaande.forEach(({ member, poging }) => {
    const row = el(`
      <div class="row">
        <div>
          <div style="font-weight:600">${escapeHtml(member.naam || member.id)}</div>
          <div class="muted" style="font-size:12px">Ingediend op ${datumTijdOmWeergave(poging.afgelegdOp)}${poging.duurSeconden != null ? ` &middot; duurtijd ${formatMMSS(poging.duurSeconden * 1000)}` : ""}</div>
        </div>
        <button class="btn btn-gold btn-sm">Controleren</button>
      </div>
    `);
    row.querySelector("button").addEventListener("click", () => openExamenControleForm(rubriek, member.id, poging.id));
    lijst.appendChild(row);
  });
  return wrap;
}
// Controlemodal voor Leiding: toont alle vragen met het gegeven antwoord, het juiste antwoord en de
// eindscore, en vereist een expliciete bevestiging. Bij "niet geslaagd" is een herkansingsdatum
// verplicht in te vullen voor de bevestiging mogelijk is (Leiding kiest deze datum zelf per geval).
function openExamenControleForm(rubriek, memberId, pogingId){
  const m = db.members.find(x => x.id === memberId);
  if (!m) return;
  const rec = opleidingRecord(m, rubriek.key);
  const poging = rec.pogingen.find(p => p.id === pogingId);
  if (!poging) return;
  const vragenHtml = poging.vragen.map((v, i) => `
    <div class="card" style="margin-bottom:8px">
      <div style="font-weight:600;margin-bottom:8px">${i + 1}. ${escapeHtml(v.vraag)}</div>
      ${v.opties.map((o, oi) => {
        const isJuist = oi === v.juisteIndex;
        const isGegeven = oi === v.gegevenIndex;
        let kleur = "var(--muted)";
        if (isJuist) kleur = "var(--green)";
        else if (isGegeven) kleur = "#e05f5f";
        return `<div style="font-size:12px;color:${kleur};${isJuist || isGegeven ? "font-weight:700" : ""}">${isJuist ? CHECK_SVG : (isGegeven ? CROSS_SVG : "")}${escapeHtml(o)}${isGegeven && !isJuist ? " (gegeven antwoord)" : ""}</div>`;
      }).join("")}
      ${v.gegevenIndex === null || v.gegevenIndex === undefined ? `<div style="font-size:12px;color:#e05f5f;margin-top:4px">Niet beantwoord</div>` : ""}
    </div>
  `).join("");
  openModal(`
    <div id="examenControleBody">
      <div class="section-title" style="margin-bottom:10px">${escapeHtml(rubriek.titel)} &mdash; examen van ${escapeHtml(m.naam || m.id)}</div>
      <div class="card" style="margin-bottom:14px;display:flex;gap:24px">
        <div><div class="muted" style="font-size:11px">Score</div><div style="font-weight:700;font-size:16px">${poging.percentage}%</div></div>
        <div><div class="muted" style="font-size:11px">Resultaat</div><div style="font-weight:700;font-size:16px;color:${poging.geslaagd ? "var(--green)" : "#e05f5f"}">${poging.geslaagd ? "Geslaagd" : "Niet geslaagd"}</div></div>
        <div><div class="muted" style="font-size:11px">Afgelegd op</div><div style="font-weight:700;font-size:16px">${datumTijdOmWeergave(poging.afgelegdOp)}</div></div>
        ${poging.duurSeconden != null ? `<div><div class="muted" style="font-size:11px">Duurtijd</div><div style="font-weight:700;font-size:16px">${formatMMSS(poging.duurSeconden * 1000)}</div></div>` : ""}
      </div>
      ${vragenHtml}
      ${!poging.geslaagd ? `
        <div class="field" style="margin-top:10px"><label>Herkansing mogelijk vanaf</label><input id="fHerkansing" placeholder="DD/MM/JJJJ"></div>
        <div id="herkansingError" style="display:none;margin-bottom:6px;color:#e05f5f;font-size:12px">Vul een geldige datum in.</div>
      ` : ""}
      <button class="btn btn-gold" id="bevestigExamenBtn" style="margin-top:10px">Bevestigen</button>
    </div>
  `, true);
  const fHerkansingEl = document.getElementById("fHerkansing");
  if (fHerkansingEl) fHerkansingEl.addEventListener("input", (e) => { e.target.value = fmtDateInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, datumIsGeldig); });
  document.getElementById("bevestigExamenBtn").addEventListener("click", () => {
    let herkansingVanaf = null;
    if (!poging.geslaagd){
      const inputEl = document.getElementById("fHerkansing");
      const val = inputEl.value.trim();
      if (!val || !datumIsGeldig(val) || val === ""){
        document.getElementById("herkansingError").style.display = "block";
        return;
      }
      herkansingVanaf = val;
    }
    confirmModal(`Resultaat bevestigen (${poging.geslaagd ? "geslaagd" : "niet geslaagd"})? De kandidaat krijgt hierna toegang tot de resultaten.`, () => {
      poging.gecontroleerdDoor = getSession().naam || getSession().id;
      poging.gecontroleerdOp = nuAlsDatumTijd();
      if (herkansingVanaf) poging.herkansingVanaf = herkansingVanaf;
      logActiviteit(getSession(), `Theoretisch examen ${rubriek.titel} van ${m.naam || m.id} bevestigd (${poging.geslaagd ? "geslaagd" : "niet geslaagd"})`);
      DB.save(db);
      closeModal();
      render();
    }, "Bevestigen", "positief");
  });
}
// Praktijkstatus-labels (zie opleidingRecord().praktijk.status), gebruikt in zowel het
// Leiding-beheerscherm hieronder als de latere opleidingshistoriek (fase 5). "Gestart" en "Lopende"
// waren in de praktijk niet te onderscheiden en zijn samengevoegd tot enkel "Lopende" (zie migratie
// hierboven bij de leden-normalisatie).
const PRAKTIJK_STATUS_LABEL = { lopende: "Lopende", geslaagd: "Geslaagd", "niet-geslaagd": "Niet geslaagd" };
// Kleur voor de eindstatus van een praktijkevaluatie, zoals elders al gebruikt voor het
// theoretisch examen (geslaagd = groen, niet geslaagd = rood). "Lopende" (of geen status) krijgt
// bewust geen kleur &mdash; dat is geen eindstatus.
function praktijkStatusKleur(status){
  if (status === "geslaagd") return "var(--green)";
  if (status === "niet-geslaagd") return "#e05f5f";
  return "inherit";
}
// Eén kaartje met status (gekleurd)/datum/evaluator voor één praktijkevaluatie-resultaat &mdash; gedeeld
// tussen de kandidaatweergave en het Resultaten-blokje (zie hieronder), zodat een eerdere, door een
// herkansing ingehaalde poging er identiek uitziet als het huidige resultaat, enkel met een ander
// label erboven.
function praktijkResultaatKaartHtml(entry, label){
  return `
    <div class="card" style="margin-bottom:8px">
      ${label ? `<div class="muted" style="font-size:11px;text-transform:uppercase;font-weight:700;margin-bottom:8px">${label}</div>` : ""}
      <div style="display:flex;gap:24px;flex-wrap:wrap">
        <div><div class="muted" style="font-size:11px">Status</div><div style="font-weight:700;font-size:16px;color:${praktijkStatusKleur(entry.status)}">${entry.status ? PRAKTIJK_STATUS_LABEL[entry.status] : "Nog niet gestart"}</div></div>
        <div><div class="muted" style="font-size:11px">Datum</div><div style="font-weight:700;font-size:16px">${entry.datum || "&mdash;"}</div></div>
        <div><div class="muted" style="font-size:11px">Evaluator</div><div style="font-weight:700;font-size:16px">${escapeHtml(entry.evaluator || "")}</div></div>
      </div>
    </div>`;
}
// Alle kaartjes voor deze praktijkevaluatie, oudste eerst: de allereerste poging heet gewoon
// "Praktijkevaluatie" (dat is geen herkansing); pas een volgende poging, na "Herkansing starten"
// (zie renderPraktijkEvaluatie), heet effectief "Herkansing 1", "Herkansing 2", enz. Labels worden
// enkel getoond zodra er effectief een herkansing is (anders is er toch maar één kaartje, dus
// overbodig) &mdash; zo blijft voor de kandidaat duidelijk dat een eerdere mislukte poging nog gevolgd
// werd door een nieuwe kans, i.p.v. stilzwijgend te verdwijnen.
function praktijkGeschiedenisHtml(rec){
  const eerdere = rec.praktijkHistoriek || [];
  const alle = eerdere.concat([rec.praktijk]);
  const toonLabels = alle.length > 1;
  return alle.map((e, i) => {
    let label = "";
    if (toonLabels){
      label = i === 0 ? "Praktijkevaluatie" : `Herkansing ${i}`;
      if (i === alle.length - 1) label += " (huidig)";
    }
    return praktijkResultaatKaartHtml(e, label);
  }).join("");
}
// Is de theorie voor dit lid (effectief, los van de sessie/viewer) geslaagd? Kijkt naar de laatst
// gecontroleerde poging &mdash; zodra die geslaagd is, blijft dat zo (er komen geen nieuwe pogingen meer
// bij zolang de kandidaat in de fase "theorie-geslaagd" zit, zie rechercheOpleidingFase).
function theorieGeslaagdVoorLid(m, rubriek){
  const rec = opleidingRecord(m, rubriek.key);
  const gecontroleerd = rec.pogingen.filter(p => p.gecontroleerdOp);
  const laatste = gecontroleerd.length ? gecontroleerd[gecontroleerd.length - 1] : null;
  return !!(laatste && laatste.geslaagd);
}
// Specialisatie (of, bij de basisopleiding, de rol "Rechercheur") effectief toekennen. Pas mogelijk
// nadat zowel de theorie als de praktijk geslaagd zijn (zie renderPraktijkEvaluatie, die deze functie
// pas aanbiedt wanneer dat zo is). Na toekenning verdwijnt de kandidaatstatus vanzelf (de voorwaarde
// in rechercheRubriekIsKandidaat is dan niet meer waar), terwijl de handleiding en het resultaat
// raadpleegbaar blijven (rechercheRubriekIsBehaald is dan immers waar, dus fase "behaald").
function kentRechercheRubriekToe(m, rubriek){
  confirmModal(`${escapeHtml(rubriek.titel)} toekennen aan ${escapeHtml(m.naam)}? Dit kan niet ongedaan gemaakt worden vanaf hier.`, () => {
    const t = toewijzingVoorGroep(m, groepVanRubriek(rubriek));
    if (!t) return;
    if (rubriek.type === "specialisatie"){
      if (!Array.isArray(t.specialisaties)) t.specialisaties = [];
      if (!t.specialisaties.includes(rubriek.specialisatie)) t.specialisaties.push(rubriek.specialisatie);
      t.kandidaatSpecialisaties = (t.kandidaatSpecialisaties || []).filter(s => s !== rubriek.specialisatie);
    } else if (rubriek.type === "basis" && t.rol === "opleiding"){
      t.rol = "lid";
    } else if (rubriek.type === "custom"){
      t.kandidaatCustom = (t.kandidaatCustom || []).filter(k => k !== rubriek.key);
      // Optionele toekenning, enkel indien zo ingesteld bij het aanmaken van deze opleiding (zie
      // openNieuweOpleidingForm) — anders is dit puur registratie, zonder effect op rol/specialisatie.
      if (rubriek.toekenning && rubriek.toekenning.type === "specialisatie"){
        if (!Array.isArray(t.specialisaties)) t.specialisaties = [];
        if (!t.specialisaties.includes(rubriek.toekenning.waarde)) t.specialisaties.push(rubriek.toekenning.waarde);
      } else if (rubriek.toekenning && rubriek.toekenning.type === "rol"){
        // Enkel een effectieve promotie (nooit terugzetten) — een lid dat al Hoofdrechercheur of
        // Leiding is, verliest die rol dus niet door een lagere opleiding alsnog toe te kennen.
        if ((RECHERCHE_ROL_RANG[t.rol] ?? 0) < (RECHERCHE_ROL_RANG[rubriek.toekenning.waarde] ?? 0)) t.rol = rubriek.toekenning.waarde;
      }
    }
    const rec = ensureOpleidingRecord(m, rubriek.key);
    rec.toegekendOp = nuAlsDatum();
    rec.toegekendDoor = getSession().naam || getSession().id;
    logActiviteit(getSession(), `${rubriek.titel} toegekend aan ${m.naam}`);
    DB.save(db);
    render();
  }, "Toekennen", "positief");
}
// Kandidaten die voor deze rubriek in de praktijkevaluatie-fase zitten: theorie behaald, nog niet
// toegekend. Apart gezet (i.p.v. enkel in renderPraktijkEvaluatie zelf) zodat ook de subtab-label
// (zie renderRechercheOpleidingenBlok) hetzelfde aantal kan tonen als telbadge.
function praktijkKandidatenVoorRubriek(rubriek){
  const groep = groepVanRubriek(rubriek);
  return zichtbareLedenVanEenheid(eenheidVanGroep(groep)).filter(m => {
    if (!toewijzingVoorGroep(m, groep)) return false;
    const rec = opleidingRecord(m, rubriek.key);
    const theorieOk = rubriekVereistTheorie(rubriek) ? theorieGeslaagdVoorLid(m, rubriek) : true;
    return theorieOk && !rec.toegekendOp;
  });
}
// Zelfde lijst, maar enkel de kandidaten die nog echt een eerste/nieuwe actie vragen van Leiding:
// nog niet gestart, of geslaagd (specialisatie toekennen). Zowel "lopende" als "niet geslaagd"
// worden hier bewust uitgesloten (zie openstaandeMeldingen) &mdash; in beide gevallen is er al een
// bewuste registratie/opvolging gebeurd (een niet geslaagde evaluatie wordt pas opnieuw "lopende"
// via de eigen "Herkansing starten"-knop, zie renderPraktijkEvaluatie), dus hoeft dit niet
// voortdurend in de meldingenbel te blijven staan. De subtab-telbadge zelf blijft wel het volledige
// aantal tonen.
function praktijkActieNodigVoorRubriek(rubriek){
  return praktijkKandidatenVoorRubriek(rubriek).filter(m => {
    const rec = opleidingRecord(m, rubriek.key);
    return rec.praktijk.status !== "lopende" && rec.praktijk.status !== "niet-geslaagd";
  });
}
// Praktijkevaluatie-beheer voor Leiding: eigen tabblad (zie renderRechercheOpleidingenBlok), los van
// het Theoretisch Examen, want dit is een duidelijk aparte stap die pas relevant wordt nadat de
// theorie al bevestigd is. Toont alle kandidaten die de theorie al gehaald hebben en nog niet de
// effectieve specialisatie (resp. rol) toegewezen kregen. Status wordt per kandidaat bijgehouden
// (gestart/lopende/geslaagd/niet geslaagd); "Specialisatie toekennen" verschijnt pas zodra de
// praktijk op "geslaagd" staat.
function renderPraktijkEvaluatie(rubriek){
  const kandidaten = praktijkKandidatenVoorRubriek(rubriek);
  const wrap = el(`<div></div>`);
  if (!kandidaten.length){
    wrap.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Geen kandidaten in de praktijkevaluatie voor deze rubriek op dit moment.</div></div>`));
    return wrap;
  }
  const knopLabel = rubriek.type === "specialisatie" ? "Specialisatie toekennen" : (rubriek.type === "custom" && !rubriek.toekenning) ? "Voltooid markeren" : "Toekennen";
  kandidaten.forEach(m => {
    const rec = ensureOpleidingRecord(m, rubriek.key);
    const eerdereHerkansingen = (rec.praktijkHistoriek || []).length;
    const kaart = el(`
      <div class="card" style="margin-bottom:12px">
        <div class="row" style="margin-bottom:${rec.praktijk.evaluator ? "8px" : "0"}">
          <div style="font-weight:700">${escapeHtml(m.naam)} ${rec.praktijk.status === "geslaagd" || rec.praktijk.status === "niet-geslaagd" ? `<span style="font-weight:700;color:${praktijkStatusKleur(rec.praktijk.status)}">&middot; ${PRAKTIJK_STATUS_LABEL[rec.praktijk.status]}</span>` : ""}</div>
          <button class="btn btn-gold btn-sm" style="display:${rec.praktijk.status === "geslaagd" ? "inline-flex" : "none"}">${knopLabel}</button>
        </div>
        ${eerdereHerkansingen ? `<div class="muted" style="font-size:12px;margin-bottom:8px">Eerdere poging(en): ${(rec.praktijkHistoriek || []).map(e => `${PRAKTIJK_STATUS_LABEL[e.status] || "Nog niet gestart"} (${e.datum || "&mdash;"})`).join(", ")}</div>` : ""}
        <div class="field" style="max-width:220px;margin-bottom:${rec.praktijk.status === "niet-geslaagd" ? "0" : (rec.praktijk.evaluator ? "8px" : "0")}">
          <label>Status praktijk</label>
          <select class="praktijkStatusSelect">
            <option value="" ${!rec.praktijk.status ? "selected" : ""}>Nog niet gestart</option>
            ${Object.entries(PRAKTIJK_STATUS_LABEL).map(([val, label]) => `<option value="${val}" ${rec.praktijk.status === val ? "selected" : ""}>${label}</option>`).join("")}
          </select>
        </div>
        ${rec.praktijk.status === "niet-geslaagd" ? `<button class="btn btn-ghost btn-sm herkansingBtn" style="margin-bottom:${rec.praktijk.evaluator ? "8px" : "0"}">Herkansing starten &rarr; nieuwe regel "Lopende", dit resultaat blijft staan</button>` : ""}
        <div class="muted praktijkMeta" style="font-size:12px;${rec.praktijk.evaluator ? "" : "display:none"}">Laatst bijgewerkt door ${escapeHtml(rec.praktijk.evaluator || "")} op ${rec.praktijk.datum || ""}</div>
      </div>
    `);
    kaart.querySelector(".praktijkStatusSelect").addEventListener("change", (e) => {
      const nieuweStatus = e.target.value || null;
      // kandidaatGezien start op false zodra er een eindstatus (geslaagd/niet geslaagd) gezet wordt,
      // zodat de kandidaat hierover een melding krijgt (zie openstaandeMeldingen en de banner op de
      // praktijk-/Resultaten-tab) &mdash; voor "lopende" of "nog niet gestart" is dit veld niet relevant.
      rec.praktijk = { status: nieuweStatus, datum: nuAlsDatum(), evaluator: getSession().naam || getSession().id, kandidaatGezien: false };
      logActiviteit(getSession(), `Praktijkevaluatie ${rubriek.titel} van ${m.naam}: ${nieuweStatus ? PRAKTIJK_STATUS_LABEL[nieuweStatus] : "nog niet gestart"}`);
      DB.save(db);
      render();
    });
    // Een niet geslaagde praktijkevaluatie krijgt, naast de gewone statuskeuze hierboven, deze
    // duidelijke eigen knop om een herkansing te starten (i.p.v. stilzwijgend terug "Lopende" te
    // moeten kiezen in de lijst). Het niet-geslaagde resultaat wordt hierbij bewaard in
    // rec.praktijkHistoriek (zie praktijkGeschiedenisHtml) i.p.v. overschreven, zodat het voor de
    // kandidaat duidelijk blijft dat het om een herkansing gaat en niet om een eerste poging; daarna
    // start een nieuwe, lege "Lopende"-regel, zodat ook de meldingenbel weer stil valt (zie
    // praktijkActieNodigVoorRubriek).
    const herkansingBtn = kaart.querySelector(".herkansingBtn");
    if (herkansingBtn) herkansingBtn.addEventListener("click", () => {
      confirmModal(`Herkansing starten voor ${escapeHtml(rubriek.titel)} van ${escapeHtml(m.naam)}? Het huidige resultaat ("Niet geslaagd") blijft zichtbaar als eerdere poging; de status gaat terug naar "Lopende".`, () => {
        if (!Array.isArray(rec.praktijkHistoriek)) rec.praktijkHistoriek = [];
        rec.praktijkHistoriek.push(rec.praktijk);
        rec.praktijk = { status: "lopende", datum: nuAlsDatum(), evaluator: getSession().naam || getSession().id, kandidaatGezien: true };
        logActiviteit(getSession(), `Praktijkevaluatie ${rubriek.titel} van ${m.naam}: herkansing gestart (terug naar lopende)`);
        DB.save(db);
        render();
      }, "Herkansing starten", "positief");
    });
    const toekenBtn = kaart.querySelector("button.btn-gold");
    toekenBtn.addEventListener("click", () => kentRechercheRubriekToe(m, rubriek));
    wrap.appendChild(kaart);
  });
  return wrap;
}
// Rechtstreekse toekenning voor de basisopleiding: geen praktijkevaluatie (zie subtabs hierboven),
// dus zodra de theorie geslaagd is kan de rol "Rechercheur" meteen toegekend worden. Enkel gebruikt
// voor rubriek.type === "basis" &mdash; de specialisaties lopen via renderPraktijkEvaluatie.
function renderKlaarVoorToekenningBasis(rubriek){
  const kandidaten = praktijkKandidatenVoorRubriek(rubriek);
  if (!kandidaten.length) return el(`<div></div>`);
  const wrap = el(`
    <div class="card" style="margin-bottom:16px;border-color:var(--gold)">
      <div class="section-title" style="margin-bottom:10px">Klaar voor toekenning (${kandidaten.length})</div>
      <div id="toekenningLijst" style="display:flex;flex-direction:column;gap:8px"></div>
    </div>
  `);
  const lijst = wrap.querySelector("#toekenningLijst");
  const knopLabel = rubriek.type === "basis" ? "Rol toekennen" : (rubriek.type === "custom" && !rubriek.toekenning) ? "Voltooid markeren" : "Toekennen";
  kandidaten.forEach(m => {
    const row = el(`
      <div class="row">
        <div style="font-weight:600">${escapeHtml(m.naam)}</div>
        <button class="btn btn-gold btn-sm">${knopLabel}</button>
      </div>
    `);
    row.querySelector("button").addEventListener("click", () => kentRechercheRubriekToe(m, rubriek));
    lijst.appendChild(row);
  });
  return wrap;
}
function renderExamenVragenBeheer(rubriek){
  // Wordt enkel getoond als kanBeheren (zie aanroep in renderOpleidingenBlokVoorGroep), wat gelijk
  // is aan magExamenVragenBeheren hierboven &mdash; dus geen aparte "geen toegang"-val meer nodig.
  const vragen = db.examenVragen[rubriek.key] || [];
  const instelling = examenInstellingVoorRubriek(rubriek.key);
  const wrap = el(`
    <div>
      <div id="openstaandeExamensSlot"></div>
      <div id="vragenBeheerSlot"></div>
    </div>
  `);
  wrap.querySelector("#openstaandeExamensSlot").appendChild(renderOpenstaandeExamens(rubriek));
  const beheerSlot = wrap.querySelector("#vragenBeheerSlot");
  const beheer = el(`
    <div>
      <div class="card" style="margin-bottom:16px">
        <div class="section-title" style="margin-bottom:10px">Instellingen</div>
        <div class="field" style="max-width:220px"><label>Tijdslimiet (minuten)</label><input id="fTijdslimiet" type="number" min="1" value="${instelling.tijdslimietMinuten}"></div>
        <div class="field" style="max-width:280px"><label>Aantal vragen per afname (leeg = alle ${vragen.length})</label><input id="fAantalVragen" type="number" min="1" value="${instelling.aantalVragen || ""}"></div>
        <div class="hint">Slaagdrempel: ${EXAMEN_SLAAGDREMPEL}% (vast ingesteld, met giscorrectie per vraag). Bij elke afname (ook een herkansing) wordt automatisch een willekeurige subset uit de vragenbank getrokken, in willekeurige volgorde en met geschudde antwoordopties &mdash; zo krijgt een herkansing niet noodzakelijk dezelfde vragen te zien als de eerste poging. Vul hierboven een kleiner aantal in dan de volledige bank om dat effect te laten optreden; laat leeg om altijd alle vragen te gebruiken (wel nog steeds geschud).</div>
        <button class="btn btn-ghost btn-sm" id="saveInstellingBtn" style="margin-top:10px">Opslaan</button>
      </div>
      <div class="section-title" style="margin-bottom:10px">Examenvragen (${vragen.length})</div>
      <button class="btn btn-gold btn-sm" id="addVraagBtn" style="margin-bottom:14px">+ Vraag toevoegen</button>
      <div id="vragenLijst"></div>
    </div>
  `);
  beheer.querySelector("#saveInstellingBtn").addEventListener("click", () => {
    const n = Math.max(1, Number(document.getElementById("fTijdslimiet").value) || 20);
    const aantalRaw = document.getElementById("fAantalVragen").value.trim();
    const aantalVragen = aantalRaw ? Math.max(1, Number(aantalRaw) || 1) : null;
    db.examenInstellingen[rubriek.key] = { tijdslimietMinuten: n, aantalVragen };
    DB.save(db);
    render();
  });
  beheer.querySelector("#addVraagBtn").addEventListener("click", () => openExamenVraagForm(rubriek, null));
  const lijst = beheer.querySelector("#vragenLijst");
  if (!vragen.length) lijst.appendChild(el(`<div class="muted" style="font-size:13px">Nog geen vragen toegevoegd &mdash; kandidaten kunnen pas starten zodra er minstens één vraag is.</div>`));
  vragen.forEach((v, idx) => {
    const row = el(`
      <div class="card" style="margin-bottom:8px">
        <div style="font-weight:600;margin-bottom:6px">${idx + 1}. ${escapeHtml(v.vraag)}</div>
        ${v.opties.map((o, oi) => `<div style="font-size:12px;${oi === v.juisteIndex ? "color:var(--green);font-weight:700" : "color:var(--muted)"}">${oi === v.juisteIndex ? CHECK_SVG : ""}${escapeHtml(o)}</div>`).join("")}
        <div style="margin-top:8px;display:flex;gap:8px">
          <button class="btn btn-ghost btn-sm edit-vraag">Bewerken</button>
          <button class="btn btn-danger btn-sm del-vraag">Verwijderen</button>
        </div>
      </div>
    `);
    row.querySelector(".edit-vraag").addEventListener("click", () => openExamenVraagForm(rubriek, v.id));
    row.querySelector(".del-vraag").addEventListener("click", () => {
      confirmModal(`Vraag "${escapeHtml(v.vraag)}" verwijderen?`, () => {
        db.examenVragen[rubriek.key] = (db.examenVragen[rubriek.key] || []).filter(x => x.id !== v.id);
        DB.save(db);
        render();
      });
    });
    lijst.appendChild(row);
  });
  beheerSlot.appendChild(beheer);
  return wrap;
}
// mm:ss-weergave van een resterende tijd in milliseconden (nooit negatief getoond).
function formatMMSS(ms){
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
// Examen effectief indienen: berekent de score (met giscorrectie, zie berekenExamenScore) op basis
// van de bevroren vragen-snapshot van de actieve sessie (dus onafhankelijk van latere wijzigingen
// aan de vragenbank), bewaart de poging en wist de actieve sessie. Het resultaat zelf wordt bewust
// niet aan de kandidaat getoond &mdash; dat gebeurt pas na bevestiging door Leiding (zie fase 3).
function dienExamenIn(rubriek, liveM, rec, antwoorden){
  const sessieData = rec.actieveSessie;
  if (!sessieData) return;
  const vragenMetAntwoord = sessieData.vragen.map(v => ({
    vraagId: v.vraagId, vraag: v.vraag, opties: v.opties, juisteIndex: v.juisteIndex,
    gegevenIndex: (antwoorden[v.vraagId] !== undefined) ? antwoorden[v.vraagId] : null
  }));
  const resultaat = berekenExamenScore(vragenMetAntwoord);
  // Duurtijd van de afname (in seconden, vanaf het bewaarde startmoment tot nu) &mdash; geen
  // beoordeling op zich, maar een nuttig gegeven voor Leiding bij de controle: een opvallend korte
  // duurtijd kan erop wijzen dat iemand het examen niet ernstig genomen heeft.
  const duurSeconden = sessieData.gestartOp ? Math.max(0, Math.round((Date.now() - new Date(sessieData.gestartOp).getTime()) / 1000)) : null;
  rec.pogingen.push({
    id: "pog" + Date.now(),
    afgelegdOp: nuAlsDatumTijd(),
    duurSeconden,
    vragen: vragenMetAntwoord,
    score: resultaat.score,
    percentage: resultaat.percentage,
    geslaagd: resultaat.geslaagd,
    gecontroleerdDoor: null,
    gecontroleerdOp: null,
    herkansingVanaf: null,
    // Blijft false tot de kandidaat de Resultaten-pagina één keer bekeken heeft ná bevestiging door
    // Leiding; stuurt de eenmalige "resultaten beschikbaar"-banner (zie renderRechercheOpleidingenBlok).
    kandidaatGezien: false
  });
  rec.actieveSessie = null;
  logActiviteit(getSession(), `Theoretisch examen ${rubriek.titel} ingediend, wacht op verwerking door Leiding`);
  DB.save(db);
}
// De eigenlijke examenafname: timer bovenaan (gebaseerd op het bewaarde startmoment, dus blijft
// correct lopen over een herlaad van de pagina heen), de bevroren vragen uit de actieve sessie, en
// een indienknop. Bij het verstrijken van de tijd wordt automatisch ingediend met wat er op dat
// moment ingevuld is.
function renderActieveExamenSessie(rubriek, liveM, rec){
  const instelling = examenInstellingVoorRubriek(rubriek.key);
  const sessieData = rec.actieveSessie;
  const eindTijd = new Date(sessieData.gestartOp).getTime() + instelling.tijdslimietMinuten * 60000;
  if (Date.now() >= eindTijd){
    dienExamenIn(rubriek, liveM, rec, {});
    render();
    return el(`<div class="card"><div class="muted" style="font-size:13px">De tijd was reeds verstreken; het examen werd automatisch ingediend.</div></div>`);
  }
  const antwoorden = {};
  const wrap = el(`
    <div>
      <div class="card" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;border-color:var(--gold)">
        <div style="font-weight:700">Resterende tijd</div>
        <div id="examenTimer" class="mono" style="font-size:20px;font-weight:800"></div>
      </div>
      <div id="examenVragenWrap"></div>
      <button class="btn btn-gold" id="indienExamenBtn" style="margin-top:10px">Examen indienen</button>
    </div>
  `);
  const vragenWrap = wrap.querySelector("#examenVragenWrap");
  sessieData.vragen.forEach((v, i) => {
    const vraagEl = el(`
      <div class="card" style="margin-bottom:12px">
        <div class="row" style="align-items:flex-start;margin-bottom:10px">
          <div style="font-weight:600">${i + 1}. ${escapeHtml(v.vraag)}</div>
          <span class="wisAntwoordLink" style="font-size:12px;font-weight:700;color:var(--gold);text-decoration:underline;cursor:pointer;white-space:nowrap;visibility:hidden">&times; Antwoord wissen</span>
        </div>
        ${v.opties.map((o, oi) => `
          <label style="display:block;margin-bottom:8px;font-size:13px;font-weight:400;text-transform:none;letter-spacing:0">
            <input type="radio" name="examenVraag_${v.vraagId}" value="${oi}"> ${escapeHtml(o)}
          </label>`).join("")}
      </div>
    `);
    // Giscorrectie (zie berekenExamenScore) houdt in dat een blanco antwoord niets kost, in
    // tegenstelling tot een fout antwoord &mdash; maar een native radioknop kan niet zomaar opnieuw
    // uitgevinkt worden eenmaal aangeklikt. Deze link maakt het alsnog mogelijk om bewust terug te
    // gaan naar "geen antwoord" bij twijfel, i.p.v. verplicht een gok te moeten laten staan.
    const wisLink = vraagEl.querySelector(".wisAntwoordLink");
    const radios = vraagEl.querySelectorAll(`input[name="examenVraag_${v.vraagId}"]`);
    radios.forEach(r => {
      r.addEventListener("change", () => {
        antwoorden[v.vraagId] = Number(r.value);
        wisLink.style.visibility = "visible";
      });
    });
    wisLink.addEventListener("click", () => {
      radios.forEach(r => { r.checked = false; });
      delete antwoorden[v.vraagId];
      wisLink.style.visibility = "hidden";
    });
    vragenWrap.appendChild(vraagEl);
  });
  const timerEl = wrap.querySelector("#examenTimer");
  let afgerond = false;
  timerEl.textContent = formatMMSS(eindTijd - Date.now());
  const handle = setInterval(() => {
    if (afgerond || !document.body.contains(timerEl)){ clearInterval(handle); return; }
    const resterend = eindTijd - Date.now();
    if (resterend <= 0){
      afgerond = true;
      clearInterval(handle);
      dienExamenIn(rubriek, liveM, rec, antwoorden);
      render();
      return;
    }
    timerEl.textContent = formatMMSS(resterend);
  }, 1000);
  wrap.querySelector("#indienExamenBtn").addEventListener("click", () => {
    confirmModal("Examen indienen? Dit kan niet meer ongedaan gemaakt worden.", () => {
      afgerond = true;
      clearInterval(handle);
      dienExamenIn(rubriek, liveM, rec, antwoorden);
      render();
    }, "Indienen", "positief");
  });
  return wrap;
}
// Startscherm (met waarschuwing) of, indien al gestart, de actieve examensessie zelf.
function renderExamenAfleggen(rubriek, session){
  const liveM = db.members.find(x => x.id === session.id);
  if (!liveM) return el(`<div class="card"><div class="muted" style="font-size:13px">Kon lidgegevens niet laden.</div></div>`);
  const rec = ensureOpleidingRecord(liveM, rubriek.key);
  if (rec.actieveSessie) return renderActieveExamenSessie(rubriek, liveM, rec);
  const vragenBank = db.examenVragen[rubriek.key] || [];
  if (!vragenBank.length){
    return el(`<div class="card"><div class="muted" style="font-size:13px">Leiding heeft nog geen examenvragen toegevoegd voor deze rubriek &mdash; je kan nog niet starten.</div></div>`);
  }
  const instelling = examenInstellingVoorRubriek(rubriek.key);
  // Aantal effectief te trekken vragen voor deze afname: de ingestelde waarde (zie
  // examenInstellingVoorRubriek), begrensd op de grootte van de volledige bank zodat een intussen
  // ingekrompen bank nooit een te hoog aantal probeert te trekken.
  const aantalVragenExamen = instelling.aantalVragen ? Math.min(instelling.aantalVragen, vragenBank.length) : vragenBank.length;
  const wrap = el(`
    <div class="card" style="border-color:var(--gold);background:linear-gradient(180deg,#171109,var(--panel))">
      <div class="section-title" style="margin-bottom:10px">Voor je start</div>
      <div style="font-size:13px;line-height:1.6;margin-bottom:16px">
        Dit examen bestaat uit ${aantalVragenExamen} meerkeuzevragen${aantalVragenExamen < vragenBank.length ? `, willekeurig gekozen uit een vragenbank van ${vragenBank.length}` : ""}, telkens in willekeurige volgorde en met geschudde antwoordopties &mdash; bij een eventuele herkansing krijg je dus niet noodzakelijk exact dezelfde samenstelling te zien. Je hebt <strong>${instelling.tijdslimietMinuten} minuten</strong> de tijd vanaf het moment dat je start; bij het verstrijken van de tijd wordt het examen automatisch ingediend zoals het op dat moment staat.
        <br><br>
        <strong>Belangrijk:</strong> eenmaal gestart kan je niet meer terugkeren naar de opleidingspagina tot je het examen hebt ingediend (of de tijd verstreken is). Zorg dat je klaar bent om te beginnen voor je op "Start examen" klikt.
      </div>
      <button class="btn btn-gold" id="startExamenBtn">Start examen</button>
    </div>
  `);
  wrap.querySelector("#startExamenBtn").addEventListener("click", () => {
    confirmModal("Examen starten? Je kan vanaf dit moment niet meer terugkeren naar de opleidingspagina tot het examen ingediend is.", () => {
      // De vragen (en per vraag de antwoordopties) worden hier, bij het starten, eenmalig gekozen en
      // geschud en dan bevroren in de actieve sessie &mdash; een latere wijziging aan de vragenbank
      // tijdens het examen heeft dus geen invloed meer op een reeds gestarte afname.
      const gekozenVragen = shuffleArray(vragenBank).slice(0, aantalVragenExamen);
      rec.actieveSessie = {
        gestartOp: new Date().toISOString(),
        vragen: gekozenVragen.map(v => {
          const geschudOpties = shuffleArray(v.opties.map((o, oi) => ({ tekst: o, juist: oi === v.juisteIndex })));
          return {
            vraagId: v.id,
            vraag: v.vraag,
            opties: geschudOpties.map(o => o.tekst),
            juisteIndex: geschudOpties.findIndex(o => o.juist)
          };
        })
      };
      DB.save(db);
      render();
    }, "Start examen", "positief");
  });
  return wrap;
}
// LRD-opleidingenblok: iedereen binnen de Recherche ziet alle 4 de rubrieken (de tegeltjes zelf
// zijn geen afgeschermde inhoud), maar enkel wie eraan voldoet (zie magRechercheRubriekZien) kan
// een rubriek ook effectief openen &mdash; bij een niet-vervulde voorwaarde is het tegeltje gewoon
// niet klikbaar, met een korte uitleg waarom. Eenmaal geopend volgt de detailpagina met de 3
// onderdelen (Theoretisch Examen / Opleiding-Handleiding / Resultaten), elk vergrendeld of niet
// naargelang de fase van de sessie binnen deze rubriek (zie rechercheOpleidingFase).
// Opleidingshistoriek (fase 5): enkel voor Leiding, los van één specifieke rubriek-pagina (zie
// view.opleidingHistoriek hierboven), zodat alle 4 rubrieken in één overzicht raadpleegbaar zijn.
// Eén tabel per rubriek, met telkens enkel de leden die er effectief gegevens voor hebben (minstens
// één examenpoging, een praktijkregistratie, of een toekenning).
// Verwijdert alle opleidingsgegevens van een lid voor één rubriek (examenpogingen, praktijk,
// toekenning) en zet een eventueel al toegekende specialisatie/rol weer terug &mdash; enkel bedoeld
// om testgegevens op te ruimen, dus bewust beperkt tot admin (zie renderOpleidingsHistoriek) en niet
// tot "Leiding" in het algemeen.
function verwijderOpleidingsRecord(m, rubriek){
  confirmModal(`Alle opleidingsgegevens voor "${escapeHtml(rubriek.titel)}" van ${escapeHtml(m.naam)} verwijderen? Dit verwijdert examenpogingen, praktijkregistratie en een eventuele toekenning, en trekt een reeds toegekende specialisatie/rol terug in. Dit is enkel bedoeld om testgegevens op te ruimen en kan niet ongedaan gemaakt worden.`, () => {
    const t = toewijzingVoorGroep(m, groepVanRubriek(rubriek));
    if (t){
      if (rubriek.type === "specialisatie"){
        t.specialisaties = (t.specialisaties || []).filter(s => s !== rubriek.specialisatie);
        t.kandidaatSpecialisaties = (t.kandidaatSpecialisaties || []).filter(s => s !== rubriek.specialisatie);
      } else if (rubriek.type === "basis" && t.rol === "lid"){
        t.rol = "opleiding";
      } else if (rubriek.type === "custom"){
        t.kandidaatCustom = (t.kandidaatCustom || []).filter(k => k !== rubriek.key);
        // Een eventuele automatische toekenning (zie kentRechercheRubriekToe/rubriek.toekenning)
        // wordt hier bewust NIET teruggedraaid: een specialisatie/rol kan intussen ook via een andere
        // weg bevestigd zijn, en dit opruimscherm is uitdrukkelijk enkel bedoeld om testgegevens van
        // de opleiding zelf (examens/praktijk/toekenningsdatum) te wissen.
      }
    }
    if (m.opleidingen) delete m.opleidingen[rubriek.key];
    logActiviteit(getSession(), `Opleidingsgegevens "${rubriek.titel}" van ${m.naam} verwijderd (opkuis testgegevens)`);
    DB.save(db);
    render();
  });
}
function renderOpleidingsHistoriek(session, groep, titel){
  const kanVerwijderen = isAdmin(session);
  const wrap = el(`
    <div>
      <div class="section-title" style="margin-bottom:16px">${escapeHtml(titel)}</div>
      <button class="btn btn-ghost btn-sm" id="terugNaarRubrieken" style="margin-bottom:16px">&larr; Terug naar opleidingen</button>
      <div class="section-title" style="margin-bottom:16px;font-size:18px">Opleidingshistoriek</div>
      <div id="historiekTabellen"></div>
    </div>
  `);
  wrap.querySelector("#terugNaarRubrieken").addEventListener("click", () => go("opleidingen"));
  const container = wrap.querySelector("#historiekTabellen");
  opleidingRubriekenVoorGroep(groep).forEach(rubriek => {
    const leden = zichtbareLedenVanEenheid(eenheidVanGroep(groep)).filter(m => toewijzingVoorGroep(m, groep)).filter(m => {
      const rec = m.opleidingen && m.opleidingen[rubriek.key];
      return !!(rec && (rec.pogingen.length || rec.toegekendOp || (rec.praktijk && rec.praktijk.status)));
    });
    const tabel = el(`
      <div style="margin-bottom:28px">
        <div class="section-title" style="margin-bottom:12px">${escapeHtml(rubriek.titel)}</div>
        <div class="card" style="padding:0;overflow-x:auto">
          <table class="simple">
            <thead><tr><th>Naam</th><th>Datum examen</th><th>Score</th><th>Resultaat</th><th>Praktijk</th><th>Evaluator</th><th>Toegekend op</th>${kanVerwijderen ? "<th></th>" : ""}</tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
    `);
    const body = tabel.querySelector("tbody");
    if (!leden.length){
      body.appendChild(el(`<tr><td colspan="${kanVerwijderen ? 8 : 7}" class="muted" style="font-size:13px">Nog geen gegevens voor deze rubriek.</td></tr>`));
    } else {
      leden.sort((a, b) => (a.volgorde ?? 0) - (b.volgorde ?? 0)).forEach(m => {
        const rec = m.opleidingen[rubriek.key];
        const laatste = rec.pogingen.length ? rec.pogingen[rec.pogingen.length - 1] : null;
        const resultaatLabel = !laatste ? "&mdash;" : (!laatste.gecontroleerdOp ? "In behandeling" : (laatste.geslaagd ? "Geslaagd" : "Niet geslaagd"));
        const eerdereHerkansingenAantal = (rec.praktijkHistoriek || []).length;
        const praktijkLabel = (rec.praktijk && rec.praktijk.status) ? `<span style="color:${praktijkStatusKleur(rec.praktijk.status)}">${PRAKTIJK_STATUS_LABEL[rec.praktijk.status]}</span>${rec.praktijk.datum ? " (" + rec.praktijk.datum + ")" : ""}${eerdereHerkansingenAantal ? ` &mdash; ${eerdereHerkansingenAantal} eerdere poging${eerdereHerkansingenAantal > 1 ? "en" : ""}` : ""}` : "&mdash;";
        const row = el(`<tr>
          <td style="font-weight:600">${escapeHtml(m.naam)}</td>
          <td>${laatste ? laatste.afgelegdOp : "&mdash;"}</td>
          <td>${laatste && laatste.gecontroleerdOp ? laatste.percentage + "%" : "&mdash;"}</td>
          <td>${resultaatLabel}</td>
          <td>${praktijkLabel}</td>
          <td>${rec.praktijk && rec.praktijk.evaluator ? escapeHtml(rec.praktijk.evaluator) : "&mdash;"}</td>
          <td>${rec.toegekendOp || "&mdash;"}</td>
          ${kanVerwijderen ? `<td><button class="btn btn-danger btn-sm verwijderHistoriekBtn">Verwijderen</button></td>` : ""}
        </tr>`);
        if (kanVerwijderen) row.querySelector(".verwijderHistoriekBtn").addEventListener("click", () => verwijderOpleidingsRecord(m, rubriek));
        body.appendChild(row);
      });
    }
    container.appendChild(tabel);
  });
  return wrap;
}
// Slotje vóór een (nog) niet-toegankelijk subtabblad (zie subtabs.forEach hieronder) — zelfde
// SVG-lijnstijl als de rest van de app (vgl. MELDINGENBEL_SVG) i.p.v. het vorige emoji-slotje.
const OPLEIDING_SLOT_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="12" height="12" style="vertical-align:-1px;margin-right:4px" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
// Fase van een lid binnen een opleidingsrubriek, los van de ingelogde sessie — zelfde logica als
// rechercheOpleidingFase (zie aldaar), maar rechtstreeks op het meegegeven lid i.p.v. via
// session.id terug op te zoeken, zodat dit ook voor andere leden dan de ingelogde gebruiker werkt.
// Gebruikt door renderOpleidingsVoortgang hieronder om voor élk lid de fase te bepalen, niet enkel
// de eigene.
function ledenFaseVoorRubriek(lid, rubriek){
  if (rechercheRubriekIsBehaald(lid, rubriek)) return "behaald";
  if (!rechercheRubriekIsKandidaat(lid, rubriek)) return "geen-toegang";
  const rec = opleidingRecord(lid, rubriek.key);
  const laatste = rec.pogingen.length ? rec.pogingen[rec.pogingen.length - 1] : null;
  if (!laatste) return "kandidaat";
  if (!laatste.gecontroleerdOp) return "wacht-op-verwerking";
  if (!laatste.geslaagd){
    if (laatste.herkansingVanaf && dateSortKey(nuAlsDatum()) < dateSortKey(laatste.herkansingVanaf)) return "niet-geslaagd-wacht-herkansing";
    return "kandidaat";
  }
  return "theorie-geslaagd";
}
// Statussen die het voortgangsoverzicht hieronder toont, in deze volgorde. "niet-geslaagd-wacht-
// herkansing" telt gewoon mee bij "kandidaat" (voor Leiding is er op dat moment toch niets te doen:
// de herkansingsdatum moet gewoon verstrijken); "behaald"/"geen-toegang" tonen we bewust niet, dat
// zijn geen actiepunten meer.
// chip: zelfde kleurcode als elders in de app (goud = er is actie van Leiding nodig, zie de
// "te controleren"-chip op de tegels; muted = nog gewoon bezig, niets te doen; blauw = tussenin).
const OPLEIDING_VOORTGANG_STATUSSEN = [
  { key: "kandidaat", label: "kandidaat", chip: "chip-muted" },
  { key: "wacht-op-verwerking", label: "wacht op verwerking", chip: "chip-gold" },
  { key: "theorie-geslaagd", label: "theorie geslaagd (wacht praktijk)", chip: "chip-open" }
];
// Open/dicht-status per (rubriek, status)-combinatie in het voortgangsoverzicht — bewust lokale
// UI-state (zelfde idee als meldingenOpen e.a.), hoeft niet in view.* te zitten.
let opleidingVoortgangOpen = {};
// Overzichtsblok bovenaan de opleidingstegellijst, enkel voor Leiding van deze groep (dezelfde
// voorwaarde als de tegellijst-knoppen hieronder): per opleiding een rij met het aantal kandidaten
// in elke fase van het traject, aanklikbaar om de namen erachter te tonen. Zo is in één oogopslag
// zichtbaar waar nog actie van Leiding verwacht wordt (vooral "wacht op verwerking" en "theorie
// geslaagd, wacht praktijk"), zonder dat Leiding elke opleiding apart moet openen om dat te zien.
function renderOpleidingsVoortgang(session, groep, titel){
  const rubrieken = opleidingRubriekenVoorGroep(groep);
  // Zonder opleidingen in deze groep (bv. AE &mdash; Interventie dat nog niets heeft) is er niets
  // om voortgang over te tonen &mdash; dan liever helemaal geen kaartje dan eentje zonder inhoud.
  if (!rubrieken.length) return null;
  const leden = zichtbareLedenVanEenheid(eenheidVanGroep(groep));
  const rijen = rubrieken.map(r => {
    const perStatus = { kandidaat: [], "wacht-op-verwerking": [], "theorie-geslaagd": [] };
    leden.forEach(lid => {
      const fase = ledenFaseVoorRubriek(lid, r);
      const bucket = fase === "niet-geslaagd-wacht-herkansing" ? "kandidaat" : fase;
      if (perStatus[bucket]) perStatus[bucket].push(lid);
    });
    const totaal = OPLEIDING_VOORTGANG_STATUSSEN.reduce((som, st) => som + perStatus[st.key].length, 0);
    return { rubriek: r, perStatus, totaal };
  });
  const rijHtml = ({ rubriek, perStatus, totaal }) => {
    if (!totaal){
      return `<div class="voortgang-rij"><div class="voortgang-rij-titel">${escapeHtml(rubriek.titel)}</div><div class="muted" style="font-size:12px">Geen kandidaten momenteel</div></div>`;
    }
    const delenHtml = OPLEIDING_VOORTGANG_STATUSSEN.filter(st => perStatus[st.key].length).map(st => {
      const k = `${rubriek.key}|${st.key}`;
      const open = !!opleidingVoortgangOpen[k];
      const namen = perStatus[st.key].map(l => escapeHtml(l.naam)).join(", ");
      return `<span class="chip ${st.chip} voortgang-status${open ? " open" : ""}" data-k="${escapeHtml(k)}">${perStatus[st.key].length} ${st.label}</span>${open ? `<div class="voortgang-namen">${namen}</div>` : ""}`;
    }).join("");
    return `<div class="voortgang-rij"><div class="voortgang-rij-titel">${escapeHtml(rubriek.titel)}</div><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start">${delenHtml}</div></div>`;
  };
  const wrap = el(`
    <div class="card" style="margin-bottom:20px">
      <div class="section-title" style="margin-bottom:10px">Opleidingsvoortgang &mdash; ${escapeHtml(titel)}</div>
      <div id="voortgangRijen">${rijen.map(rijHtml).join("")}</div>
    </div>
  `);
  wrap.querySelectorAll(".voortgang-status").forEach(span => {
    span.addEventListener("click", () => {
      opleidingVoortgangOpen[span.dataset.k] = !opleidingVoortgangOpen[span.dataset.k];
      render();
    });
  });
  return wrap;
}
function renderOpleidingenBlokVoorGroep(session, groep, titel, metDivider){
  // Opleidingshistoriek: losstaand van een specifieke rubriek, dus een eigen view-vlag i.p.v.
  // opleidingRubriek &mdash; enkel bereikbaar voor Leiding van deze groep (magOpleidingenBeherenGroep);
  // een rechtstreekse URL ernaartoe voor wie dat niet mag valt gewoon terug op de gewone tegeltjeslijst.
  if (view.tab === "opleidingen" && view.opleidingHistoriek && magOpleidingenBeherenGroep(session, groep)){
    const historiekWrap = el(`<div style="${metDivider ? "margin-top:34px;padding-top:30px;border-top:1px solid var(--border)" : ""}"></div>`);
    historiekWrap.appendChild(renderOpleidingsHistoriek(session, groep, titel));
    return historiekWrap;
  }
  const gevraagdeRubriek = (view.tab === "opleidingen" && view.opleidingRubriek)
    ? opleidingRubriekenVoorGroep(groep).find(r => r.key === view.opleidingRubriek)
    : null;
  // Rechtstreeks naar een rubriek-URL springen waar niet aan voldaan is (of die niet bestaat) mag
  // uiteraard niet alsnog toegang geven &mdash; val dan gewoon terug op de tegeltjeslijst.
  const actieveRubriek = (gevraagdeRubriek && magRechercheRubriekZien(session, gevraagdeRubriek)) ? gevraagdeRubriek : null;
  if (actieveRubriek){
    const fase = rechercheOpleidingFase(session, actieveRubriek);
    const kanBeheren = magOpleidingenBeherenGroep(session, groep);
    // Zolang een kandidaat een examen effectief aan het afleggen is (actieve, nog niet verstreken
    // sessie), toon ENKEL de examen-afname zelf: geen "Terug"-knop, geen subtabs, geen
    // kandidatenbeheer. Dat is zo bewust bedoeld (zie gesprek met Leiding): eenmaal gestart is er
    // geen weg terug naar de rest van de opleidingspagina tot het examen ingediend is.
    const liveM = !kanBeheren ? db.members.find(x => x.id === session.id) : null;
    const actieveExamenLopend = !kanBeheren && fase === "kandidaat" && liveM && !!opleidingRecord(liveM, actieveRubriek.key).actieveSessie;
    if (actieveExamenLopend){
      const detailLopend = el(`
        <div style="${metDivider ? "margin-top:34px;padding-top:30px;border-top:1px solid var(--border)" : ""}">
          <div class="section-title" style="margin-bottom:16px">${escapeHtml(titel)}</div>
          <div class="section-title" style="margin-bottom:16px;font-size:18px">${escapeHtml(actieveRubriek.titel)} &mdash; Theoretisch Examen</div>
          <div id="examenAfnameSlot"></div>
        </div>
      `);
      detailLopend.querySelector("#examenAfnameSlot").appendChild(renderExamenAfleggen(actieveRubriek, session));
      return detailLopend;
    }
    // Examen is enkel zinvol zolang je kandidaat bent. Handleiding komt enkel vrij bij een effectief
    // geslaagde theorie (als naslagwerk) &mdash; bij een niet geslaagd examen blijft ze op slot, ook
    // tijdens het wachten op een herkansing. Resultaten komen al vrij na elke bevestiging door Leiding
    // (geslaagd of niet geslaagd), maar gaan weer op slot zodra de herkansingsdatum bereikt is en de
    // kandidaat dus terug kan starten (fase valt dan terug op "kandidaat"): dan is enkel het Examen nog
    // relevant. Leiding (magOpleidingenBeheren) ziet alle 3 altijd open, los van de eigen fase, want
    // die moet kunnen beheren ongeacht of ze zelf deze specialisatie al hebben.
    const handleidingKlaar = fase === "behaald" || fase === "theorie-geslaagd";
    const resultatenKlaar = rechercheResultatenToegankelijk(session, actieveRubriek);
    // Praktijkevaluatie is pas relevant zodra de theorie behaald is (zelfde voorwaarde als Handleiding);
    // het aantal kandidaten dat er nog in zit komt, enkel voor Leiding, als telbadge op de tab zelf te
    // staan, zodat dit niet langer "verstopt" zit binnen het Theoretisch-Examen-tabblad.
    // De basisopleiding rechercheur kent geen praktijkevaluatie (enkel een theoretisch examen,
    // gevolgd door een rechtstreekse toekenning van de rol "Rechercheur") &mdash; dit tabblad bestaat
    // daarom enkel voor de specialisatie-rubrieken (OBN/CSI/GO). Voor de basisopleiding gebeurt de
    // toekenning rechtstreeks vanuit het Theoretisch-Examen-tabblad (zie renderExamenVragenBeheer).
    const vereistPraktijk = rubriekVereistPraktijk(actieveRubriek);
    const praktijkAantal = (kanBeheren && vereistPraktijk) ? praktijkKandidatenVoorRubriek(actieveRubriek).length : 0;
    const subtabs = [];
    // Voor Leiding blijven alle tabbladen altijd zichtbaar (die moet alles kunnen beheren/nakijken,
    // los van de eigen fase). Voor een kandidaat/lid verdwijnt "Theoretisch Examen" volledig (i.p.v.
    // enkel op slot) zodra de theorie al geslaagd is &mdash; dat tabblad heeft dan niets meer te melden
    // en het resultaat staat sowieso al bij "Resultaten". Een zelf aangemaakte opleiding zonder
    // theoretisch examen (zie rubriekVereistTheorie) krijgt dit tabblad helemaal niet.
    if (rubriekVereistTheorie(actieveRubriek) && (kanBeheren || fase !== "theorie-geslaagd" && fase !== "behaald")){
      subtabs.push({ key: "examen", label: "Theoretisch Examen" + (fase === "wacht-op-verwerking" ? " (reeds afgelegd)" : ""), open: fase === "kandidaat" || kanBeheren });
    }
    if (rubriekHeeftHandleiding(actieveRubriek)) subtabs.push({ key: "handleiding", label: "Opleiding / Handleiding", open: handleidingKlaar || kanBeheren });
    if (rubriekHeeftResultaten(actieveRubriek)) subtabs.push({ key: "resultaten", label: "Resultaten", open: resultatenKlaar || kanBeheren });
    // Zelfde redenering voor "Praktijkevaluatie": zodra de rubriek effectief behaald is (toegekend),
    // heeft dit tabblad voor de kandidaat zelf niets meer te doen &mdash; het praktijkresultaat komt dan
    // mee te staan bij "Resultaten" (zie hieronder) zodat het raadpleegbaar blijft.
    if (vereistPraktijk && (kanBeheren || fase !== "behaald")){
      subtabs.push({ key: "praktijk", label: "Praktijkevaluatie" + (praktijkAantal ? ` (${praktijkAantal})` : ""), open: handleidingKlaar || kanBeheren });
    }
    if (!view.opleidingSubtab || !subtabs.some(t => t.key === view.opleidingSubtab)){
      if (fase === "behaald" && subtabs.some(t => t.key === "handleiding")) view.opleidingSubtab = "handleiding";
      else if ((fase === "theorie-geslaagd" || fase === "niet-geslaagd-wacht-herkansing") && subtabs.some(t => t.key === "resultaten")) view.opleidingSubtab = "resultaten";
      else if (subtabs.some(t => t.key === "examen")) view.opleidingSubtab = "examen";
      else view.opleidingSubtab = subtabs.length ? subtabs[0].key : null;
    }
    // "Klaar voor toekenning": zonder apart praktijkgedeelte (basisopleiding, of een zelf aangemaakte
    // opleiding zonder praktijksectie) kan Leiding meteen toekennen zodra de theorie geslaagd is (of,
    // bij een opleiding zonder theoretisch examen, zodra iemand kandidaat is) &mdash; dit stond vroeger
    // binnen het Theoretisch-Examen-tabblad, maar staat nu hier los van (dat tabblad bestaat soms niet
    // eens, zie hierboven).
    const toonToekenningBoard = kanBeheren && !vereistPraktijk;
    const detail = el(`
      <div style="${metDivider ? "margin-top:34px;padding-top:30px;border-top:1px solid var(--border)" : ""}">
        <div class="section-title" style="margin-bottom:16px">${escapeHtml(titel)}</div>
        <div class="row" style="margin-bottom:16px">
          <button class="btn btn-ghost btn-sm" id="terugNaarRubrieken">&larr; Terug naar opleidingen</button>
          ${kanBeheren && actieveRubriek.type === "custom" ? `<button class="btn btn-ghost btn-sm" id="hernoemOpleidingBtn">Opleiding bewerken</button>` : ""}
          ${kanBeheren && actieveRubriek.type === "basis" ? `<button class="btn btn-ghost btn-sm" id="hernoemOpleidingBtn">Titel bewerken</button>` : ""}
          ${kanBeheren && (actieveRubriek.type === "custom" || actieveRubriek.type === "specialisatie") ? `<button class="btn btn-ghost btn-sm" id="verwijderOpleidingBtn" style="color:#e05f5f">Opleiding verwijderen</button>` : ""}
        </div>
        <div class="section-title" style="margin-bottom:16px;font-size:18px">${escapeHtml(actieveRubriek.titel)}</div>
        <div id="kandidatenBeheerSlot"></div>
        <div id="toekenningBoardSlot"></div>
        ${subtabs.length ? `<div style="display:flex;gap:6px;border-bottom:1px solid var(--border);margin-bottom:24px" id="opleidingSubtabs"></div>` : ""}
        <div id="opleidingSubtabContent"></div>
      </div>
    `);
    detail.querySelector("#terugNaarRubrieken").addEventListener("click", () => go("opleidingen"));
    const hernoemBtn = detail.querySelector("#hernoemOpleidingBtn");
    if (hernoemBtn) hernoemBtn.addEventListener("click", () => {
      if (actieveRubriek.type === "custom") bewerkCustomOpleiding(actieveRubriek);
      else hernoemOpleiding(actieveRubriek);
    });
    const verwijderBtn = detail.querySelector("#verwijderOpleidingBtn");
    if (verwijderBtn) verwijderBtn.addEventListener("click", () => {
      if (actieveRubriek.type === "specialisatie") verwijderVasteRubriek(actieveRubriek);
      else verwijderCustomOpleiding(actieveRubriek);
    });
    if (kanBeheren){
      detail.querySelector("#kandidatenBeheerSlot").appendChild(renderKandidatenBeheer(actieveRubriek));
      if (toonToekenningBoard) detail.querySelector("#toekenningBoardSlot").appendChild(renderKlaarVoorToekenningBasis(actieveRubriek));
    }
    const content = detail.querySelector("#opleidingSubtabContent");
    if (!subtabs.length){
      content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Deze opleiding heeft geen examen, handleiding, resultaten of praktijkgedeelte ingesteld &mdash; enkel kandidaten aanduiden en toekennen hierboven.</div></div>`));
      return detail;
    }
    const tabBar = detail.querySelector("#opleidingSubtabs");
    subtabs.forEach(t => {
      const b = el(`<button class="navlink" style="padding:10px 14px;${view.opleidingSubtab === t.key ? "color:var(--text);border-bottom:2px solid var(--gold)" : ""}">${t.open ? "" : OPLEIDING_SLOT_SVG}${t.label}</button>`);
      b.addEventListener("click", () => go("opleidingen", { opleidingRubriek: actieveRubriek.key, opleidingSubtab: t.key }));
      tabBar.appendChild(b);
    });
    const huidigeTab = subtabs.find(t => t.key === view.opleidingSubtab);
    if (huidigeTab.key === "examen"){
      if (kanBeheren){
        content.appendChild(renderExamenVragenBeheer(actieveRubriek));
      } else if (fase === "kandidaat"){
        content.appendChild(renderExamenAfleggen(actieveRubriek, session));
      } else if (fase === "wacht-op-verwerking"){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Uw examen werd ingediend en wacht op verwerking door Leiding.</div></div>`));
      } else if (fase === "niet-geslaagd-wacht-herkansing"){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Een nieuwe poging is nog niet mogelijk. Raadpleeg de Resultaten voor de datum waarop een herkansing kan.</div></div>`));
      } else if (fase === "theorie-geslaagd"){
        const vervolgTekst = vereistPraktijk ? "de praktijkevaluatie volgt via Leiding" : "de toekenning volgt via Leiding";
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Het theoretisch examen is reeds geslaagd. Raadpleeg de Resultaten; ${vervolgTekst}.</div></div>`));
      } else {
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Het theoretisch examen is niet (meer) van toepassing &mdash; deze rubriek is al behaald.</div></div>`));
      }
    } else if (huidigeTab.key === "handleiding"){
      if (!huidigeTab.open){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Deze handleiding komt pas beschikbaar als naslagwerk zodra het theoretisch examen met succes is afgelegd.</div></div>`));
      } else {
        // Zelfde opbouw als een Algemeen verslag: herhaalbare secties met optionele kop,
        // opgemaakte tekst en foto's &mdash; zie openHandleidingEditForm.
        const secties = (db.opleidingHandleidingen[actieveRubriek.key] || {}).secties || [];
        // Let op: bewust niet .pv-loc/.lbl (dat zijn de witte "proces-verbaal"-stijlklassen, enkel
        // bedoeld voor binnen .pv-doc) &mdash; hier gewoon .handleiding-sectie op het donkere thema.
        const sectiesHtml = secties.map((s, i) => `
          <div class="handleiding-sectie">
            ${s.kop ? `<div class="handleiding-sectie-kop">${escapeHtml(s.kop)}</div>` : ""}
            <div class="verslag-tekst">${renderSectieTekst(s.tekst)}</div>
            ${fotosGalerijHtml(s.fotos, "margin-top:14px")}
          </div>
        `).join("");
        content.appendChild(el(`
          <div class="card">
            ${kanBeheren ? `<button class="btn btn-ghost btn-sm" id="editHandleidingBtn" style="margin-bottom:14px">Bewerken</button>` : ""}
            ${secties.length ? sectiesHtml : `<div class="muted" style="font-size:13px">Nog geen handleiding ingevuld.</div>`}
          </div>
        `));
        wireFotosGalerij(content);
        if (kanBeheren) content.querySelector("#editHandleidingBtn").addEventListener("click", () => openHandleidingEditForm(actieveRubriek, session));
      }
    } else if (huidigeTab.key === "resultaten"){
      if (!huidigeTab.open){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Resultaten worden zichtbaar na het afleggen en verwerken van het theoretisch examen.</div></div>`));
      } else if (kanBeheren && !liveM){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Resultaten zijn per kandidaat te raadplegen via diens opleidingshistoriek.</div></div>`));
      } else if (!rubriekVereistTheorie(actieveRubriek)){
        // Een zelf aangemaakte opleiding zonder theoretisch examen (zie rubriekVereistTheorie) heeft
        // geen examenresultaat om te tonen &mdash; enkel, indien van toepassing, het praktijkresultaat
        // en/of de toekenningsstatus.
        const rec = liveM ? opleidingRecord(liveM, actieveRubriek.key) : { praktijk: {} };
        if (vereistPraktijk && rec.praktijk && rec.praktijk.status){
          content.appendChild(el(`<div><div class="muted" style="font-size:11px;text-transform:uppercase;font-weight:700;margin-bottom:8px">Praktijkevaluatie</div>${praktijkGeschiedenisHtml(rec)}</div>`));
        } else if (rec.toegekendOp){
          content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Deze opleiding is toegekend/voltooid op ${escapeHtml(rec.toegekendOp)}.</div></div>`));
        } else {
          content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Nog geen resultaten geregistreerd.</div></div>`));
        }
      } else {
        // liveM is hier altijd gekend (resultatenKlaar is enkel bereikbaar voor een kandidaat/lid met
        // minstens één gecontroleerde poging) &mdash; behalve voor Leiding die zelf geen kandidaat is,
        // hierboven al afgehandeld.
        const rec = liveM ? opleidingRecord(liveM, actieveRubriek.key) : { pogingen: [] };
        const gecontroleerd = rec.pogingen.filter(p => p.gecontroleerdOp);
        const laatste = gecontroleerd.length ? gecontroleerd[gecontroleerd.length - 1] : null;
        if (!laatste){
          content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Nog geen examenresultaten geregistreerd.</div></div>`));
        } else {
          const toonBanner = !kanBeheren && (!laatste.kandidaatGezien || resultatenBannerGetoond.has(laatste.id));
          const banner = toonBanner
            ? `<div class="card" style="margin-bottom:14px;border-color:var(--gold)">De resultaten van uw examen zijn beschikbaar.</div>`
            : "";
          // Het label "Theoretisch examen" verduidelijkt waar dit resultaat over gaat zodra er
          // hieronder ook een apart Praktijkevaluatie-blokje bijkomt (anders zou het net lijken alsof
          // dit ene resultaat de volledige rubriek dekt).
          const toontPraktijkBlok = vereistPraktijk && fase === "behaald" && rec.praktijk && rec.praktijk.status;
          const resultaatHtml = el(`
            <div>
              ${banner}
              <div class="card">
                ${toontPraktijkBlok ? `<div class="muted" style="font-size:11px;text-transform:uppercase;font-weight:700;margin-bottom:10px">Theoretisch examen</div>` : ""}
                <div style="display:flex;gap:24px;flex-wrap:wrap">
                  <div><div class="muted" style="font-size:11px">Status</div><div style="font-weight:700;font-size:16px;color:${laatste.geslaagd ? "var(--green)" : "#e05f5f"}">${laatste.geslaagd ? "Geslaagd" : "Niet geslaagd"}</div></div>
                  <div><div class="muted" style="font-size:11px">Score</div><div style="font-weight:700;font-size:16px">${laatste.percentage}%</div></div>
                  <div><div class="muted" style="font-size:11px">Datum van aflegging</div><div style="font-weight:700;font-size:16px">${datumTijdOmWeergave(laatste.afgelegdOp)}</div></div>
                  ${!laatste.geslaagd && laatste.herkansingVanaf ? `<div><div class="muted" style="font-size:11px">Herkansing mogelijk vanaf</div><div style="font-weight:700;font-size:16px">${laatste.herkansingVanaf}</div></div>` : ""}
                </div>
              </div>
            </div>
          `);
          content.appendChild(resultaatHtml);
          // Zodra de rubriek behaald is, verdwijnt het aparte Praktijkevaluatie-tabblad voor de
          // kandidaat (zie subtabs hierboven) &mdash; het praktijkresultaat blijft dan hier bij
          // Resultaten raadpleegbaar, met dezelfde groen/rood-kleuring als de eindstatus, en inclusief
          // een eventuele eerdere (niet-geslaagde) poging vóór een herkansing (zie
          // praktijkGeschiedenisHtml).
          if (toontPraktijkBlok){
            const praktijkKey = `${liveM.id}_${actieveRubriek.key}_${rec.praktijk.datum}`;
            const toonPraktijkBanner = !kanBeheren && (rec.praktijk.status === "geslaagd" || rec.praktijk.status === "niet-geslaagd") && (!rec.praktijk.kandidaatGezien || praktijkBannerGetoond.has(praktijkKey));
            content.appendChild(el(`
              <div style="margin-top:14px">
                ${toonPraktijkBanner ? `<div class="card" style="margin-bottom:14px;border-color:var(--gold)">De uitslag van uw praktijkevaluatie is beschikbaar.</div>` : ""}
                <div class="muted" style="font-size:11px;text-transform:uppercase;font-weight:700;margin-bottom:8px">Praktijkevaluatie</div>
                ${praktijkGeschiedenisHtml(rec)}
              </div>
            `));
            if (!kanBeheren && !rec.praktijk.kandidaatGezien){
              praktijkBannerGetoond.add(praktijkKey);
              setTimeout(() => praktijkBannerGetoond.delete(praktijkKey), 3000);
              rec.praktijk.kandidaatGezien = true;
              DB.save(db);
            }
          }
          if (!kanBeheren && !laatste.kandidaatGezien){
            // Blijft nog even in de set staan na het opslaan: DB.save triggert enkele ms later een
            // automatische re-render (via onSnapshot) met de nu al opgeslagen kandidaatGezien=true,
            // wat de banner anders meteen weer zou laten verdwijnen voor de kandidaat ze kon lezen.
            resultatenBannerGetoond.add(laatste.id);
            setTimeout(() => resultatenBannerGetoond.delete(laatste.id), 3000);
            laatste.kandidaatGezien = true;
            DB.save(db);
          }
        }
      }
    } else if (huidigeTab.key === "praktijk"){
      if (!huidigeTab.open){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">De praktijkevaluatie komt beschikbaar zodra het theoretisch examen met succes is afgelegd.</div></div>`));
      } else if (kanBeheren){
        content.appendChild(renderPraktijkEvaluatie(actieveRubriek));
      } else if (!liveM){
        content.appendChild(el(`<div class="card"><div class="muted" style="font-size:13px">Praktijkevaluaties zijn per kandidaat te raadplegen via de opleidingshistoriek.</div></div>`));
      } else {
        const rec = opleidingRecord(liveM, actieveRubriek.key);
        const status = rec.praktijk && rec.praktijk.status;
        // Zelfde banner-/geschiedenis-aanpak als bij het Resultaten-blokje hierboven (zie
        // praktijkGeschiedenisHtml): een eerdere, niet-geslaagde poging vóór een herkansing blijft
        // zichtbaar, en een nieuwe eindstatus (geslaagd/niet geslaagd) krijgt een duidelijke banner
        // totdat de kandidaat deze pagina bekeken heeft.
        const praktijkKey = `${liveM.id}_${actieveRubriek.key}_${rec.praktijk.datum}`;
        const toonPraktijkBanner = !kanBeheren && (status === "geslaagd" || status === "niet-geslaagd") && (!rec.praktijk.kandidaatGezien || praktijkBannerGetoond.has(praktijkKey));
        content.appendChild(el(`
          <div>
            ${toonPraktijkBanner ? `<div class="card" style="margin-bottom:14px;border-color:var(--gold)">De uitslag van uw praktijkevaluatie is beschikbaar.</div>` : ""}
            ${praktijkGeschiedenisHtml(rec)}
          </div>
        `));
        if (!kanBeheren && (status === "geslaagd" || status === "niet-geslaagd") && !rec.praktijk.kandidaatGezien){
          praktijkBannerGetoond.add(praktijkKey);
          setTimeout(() => praktijkBannerGetoond.delete(praktijkKey), 3000);
          rec.praktijk.kandidaatGezien = true;
          DB.save(db);
        }
      }
    }
    return detail;
  }
  const kanBeherenTegellijst = magOpleidingenBeherenGroep(session, groep);
  // Telling per rubriek van de nog niet verwerkte examens (zie openstaandeExamenControles), zodat
  // Leiding meteen op de tegel zelf ziet in WELKE rubriek er iets te controleren staat, i.p.v. enkel
  // het totaal op de navigatiebadge en dan elke rubriek apart te moeten openen om te zoeken waar.
  const openstaandePerRubriek = {};
  if (kanBeherenTegellijst){
    openstaandeExamenControles(session).forEach(o => {
      openstaandePerRubriek[o.rubriek.key] = (openstaandePerRubriek[o.rubriek.key] || 0) + 1;
    });
  }
  const rubriekTileHtml = (r) => {
    const magKlikken = magRechercheRubriekZien(session, r);
    const teControleren = openstaandePerRubriek[r.key] || 0;
    return `
      <div class="card opleiding-rubriek-tile${magKlikken ? " card-klik" : ""}" data-key="${r.key}" data-klikbaar="${magKlikken ? "1" : "0"}" style="margin-bottom:14px;${magKlikken ? "cursor:pointer" : "cursor:not-allowed;opacity:.55"}${teControleren ? ";border-color:var(--gold)" : ""}">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
          <div class="section-title" style="margin:0">${escapeHtml(r.titel)}</div>
          ${magKlikken ? "" : `<span class="chip chip-muted">Vergrendeld</span>`}
          ${teControleren ? `<span class="chip chip-gold">${teControleren} te controleren</span>` : ""}
        </div>
        <div class="muted" style="font-size:12px">${magKlikken ? "Klik om te openen" : rechercheRubriekVereisteLabel(r)}</div>
      </div>`;
  };
  // Een verwijderde vaste rubriek zit al niet meer in opleidingRubriekenVoorGroep(groep) (zie
  // verwijderVasteRubriek), dus hier is geen aparte zichtbaarheidsfilter meer nodig.
  const zichtbareRubrieken = opleidingRubriekenVoorGroep(groep);
  const buitenWrap = el(`<div style="${metDivider ? "margin-top:34px;padding-top:30px;border-top:1px solid var(--border)" : ""}"></div>`);
  // Voortgangsoverzicht enkel voor Leiding, en enkel op de tegellijst zelf (niet relevant op de
  // historiekpagina, die hierboven al met een eigen return afgehandeld is).
  if (kanBeherenTegellijst){
    const voortgangBlok = renderOpleidingsVoortgang(session, groep, titel);
    if (voortgangBlok) buitenWrap.appendChild(voortgangBlok);
  }
  const wrap = el(`
    <div>
      <div class="row" style="margin-bottom:16px">
        <div class="section-title" style="margin:0">${escapeHtml(titel)}</div>
        <div style="display:flex;gap:8px">
          ${kanBeherenTegellijst ? `<button class="btn btn-ghost btn-sm" id="nieuweOpleidingBtn">+ Nieuwe opleiding</button>` : ""}
          ${kanBeherenTegellijst ? `<button class="btn btn-ghost btn-sm" id="opleidingHistoriekBtn">Opleidingshistoriek</button>` : ""}
        </div>
      </div>
      ${zichtbareRubrieken.length ? zichtbareRubrieken.map(rubriekTileHtml).join("") : `<div class="muted" style="font-size:13px">Nog geen opleidingen aangemaakt voor deze groep.</div>`}
    </div>
  `);
  if (kanBeherenTegellijst){
    wrap.querySelector("#opleidingHistoriekBtn").addEventListener("click", () => go("opleidingen", { opleidingHistoriek: true }));
    wrap.querySelector("#nieuweOpleidingBtn").addEventListener("click", () => openNieuweOpleidingForm(groep));
  }
  wrap.querySelectorAll(".opleiding-rubriek-tile[data-klikbaar='1']").forEach(tile => {
    tile.addEventListener("click", () => go("opleidingen", { opleidingRubriek: tile.dataset.key }));
  });
  buitenWrap.appendChild(wrap);
  return buitenWrap;
}
// Dunne LRD-specifieke wrapper rond renderOpleidingenBlokVoorGroep, voor de ene bestaande call site
// die altijd over de Recherche gaat (zie renderOpleidingen).
function renderRechercheOpleidingenBlok(session, metDivider){
  return renderOpleidingenBlokVoorGroep(session, "recherche", "LRD", metDivider);
}
const OPLEIDING_GROEP_TITEL = { recherche: "LRD", tactisch: "AE — Tactisch", interventie: "AE — Interventie" };
function renderOpleidingen(session){
  // AE-integratie: LRD-opleidingen bovenaan, de 2 AE-afdelingen (Tactisch/Interventie) elk in hun
  // eigen blok eronder, volledig afgeschermd per groep &mdash; een lid ziet enkel het blok (of de
  // blokken) van de groep(en) waar het zelf een toewijzing voor heeft (dus mogelijk alle 3, bij een
  // lid dat Recherche combineert met beide AE-afdelingen); de admin ziet altijd alle 3.
  // Zodra er een specifieke opleidingsrubriek geopend is (detailpagina van bv. OBN of een zelf
  // aangemaakte AE-opleiding), toont dit enkel nog het blok van de groep waartoe die rubriek behoort
  // &mdash; niet ook de blokken van de andere groepen eronder. Op de gewone tegeltjeslijst (geen
  // rubriek open) en op de opleidingshistoriek blijven alle relevante blokken na elkaar zichtbaar.
  const groepen = zichtbareOpleidingGroepenVoor(session);
  const rubriekOpen = view.tab === "opleidingen" && !!view.opleidingRubriek && !view.opleidingHistoriek;
  const actieveGroep = rubriekOpen
    ? groepen.find(g => opleidingRubriekenVoorGroep(g).some(r => r.key === view.opleidingRubriek)) || null
    : null;
  const teTonenGroepen = actieveGroep ? [actieveGroep] : groepen;
  const wrap = el(`<div></div>`);
  teTonenGroepen.forEach((groep, i) => {
    wrap.appendChild(renderOpleidingenBlokVoorGroep(session, groep, OPLEIDING_GROEP_TITEL[groep], i > 0));
  });
  return wrap;
}

/* ---------------- Dossiers: lijst ---------------- */
function renderDossierLijst(session){
  const admin = isAdmin(session);
  const magBewerkenPerDossier = d => magDossierBewerken(d, session);
  // AE-integratie: een lid ziet enkel dossiers van de eenhe(i)d(en) waar het zelf een toewijzing voor
  // heeft; dossiers van een andere eenheid bestaan voor hen gewoon niet (niet enkel afgeschermd, maar
  // niet in de lijst) &mdash; behalve voor de (algemene) admin, die alles ziet.
  const zichtbareEenheden = zichtbareEenhedenVoor(session);
  const zichtbareDossiers = db.dossiers.filter(d => zichtbareEenheden.includes(d.eenheid || "recherche"));
  const wrap = el(`<div>
    <div class="row" style="margin-bottom:18px">
      <div class="section-title" style="margin:0">Dossiers</div>
      ${admin ? `<button class="btn btn-gold btn-sm" id="newDossierBtn">+ Nieuw dossier</button>` : ""}
    </div>
    <div style="display:flex;flex-direction:column;gap:10px" id="dossierRows"></div>
  </div>`);
  const newBtn = wrap.querySelector("#newDossierBtn");
  if (newBtn) newBtn.addEventListener("click", () => openOverzichtForm(null));
  const rows = wrap.querySelector("#dossierRows");
  // Open dossiers eerst, opsporingsdossiers (gezochte persoon) bovenaan binnen die groep; gesloten dossiers onderaan.
  const statusRank = x => (x.status === "open" ? 0 : 2) - (x.status === "open" && x.opsporing ? 1 : 0);
  const renderDossierRow = d => {
    const isClosed = d.status !== "open";
    const row = el(`<div class="card row card-klik ${isClosed ? "card-closed" : ""}" style="cursor:pointer;${d.opsporing ? "border-color:#5a2222" : ""}">
      <div style="display:flex;align-items:center;gap:16px">
        <div style="width:40px;height:40px;border-radius:10px;background:${d.opsporing ? "#2e1212" : "#1a1306"};display:flex;align-items:center;justify-content:center">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="10" cy="10" r="6" stroke="${d.opsporing ? "#e05f5f" : "#d8b36a"}" stroke-width="2"/><line x1="14.5" y1="14.5" x2="20" y2="20" stroke="${d.opsporing ? "#e05f5f" : "#d8b36a"}" stroke-width="2.4" stroke-linecap="round"/></svg>
        </div>
        <div>
          <div style="font-weight:700">${escapeHtml(d.naam)}</div>
          <div class="muted" style="font-size:12px">${escapeHtml(d.typeDelict)} &middot; geopend ${d.datumGeopend} &middot; ${d.verantwoordelijke}</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:16px">
        <span class="muted" style="font-size:12px">${d.documenten.length} documenten</span>
        ${(d.acties || []).filter(a => !a.voltooid).length ? `<span class="chip chip-gold">${(d.acties || []).filter(a => !a.voltooid).length} openstaande acties</span>` : ""}
        ${d.opsporing ? `<span class="chip chip-opsporing">OPSPORING</span>` : ""}
        <span class="chip ${d.status === "open" ? "chip-status-open" : "chip-closed"}">${d.status.toUpperCase()}</span>
        ${magBewerkenPerDossier(d) ? `<button class="btn btn-ghost btn-sm edit-dossier">Bewerken</button>` : ""}
      </div>
    </div>`);
    row.addEventListener("click", (e) => { if (!e.target.closest(".edit-dossier")) go("dossiers", { dossierId: d.id, dossierTab: "overzicht" }); });
    const editBtn = row.querySelector(".edit-dossier");
    if (editBtn) editBtn.addEventListener("click", (e) => { e.stopPropagation(); openOverzichtForm(d); });
    return row;
  };
  if (zichtbareEenheden.length > 1){
    // AE-integratie: zodra er dossiers van meer dan één eenheid te zien zijn (de admin, of een lid
    // dat zelf zowel Recherche- als AE-toewijzingen heeft) mogen die niet "door elkaar staan" — eerst
    // alle Recherche-dossiers in een duidelijk afgebakende groep, daaronder AE, elk met een eigen
    // sectiekop zodat het meteen duidelijk is bij welke eenheid een dossier hoort.
    const groepen = [
      { key: "recherche", titel: "Recherche" },
      { key: "ae", titel: "AE" }
    ].filter(g => zichtbareEenheden.includes(g.key));
    groepen.forEach(g => {
      const dossiersVanGroep = zichtbareDossiers
        .filter(d => (d.eenheid || "recherche") === g.key)
        .sort((a, b) => statusRank(a) - statusRank(b));
      if (!dossiersVanGroep.length) return;
      rows.appendChild(el(`<div class="muted" style="font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;margin:${rows.children.length ? "14px" : "0"} 0 -2px">${escapeHtml(g.titel)}</div>`));
      dossiersVanGroep.forEach(d => rows.appendChild(renderDossierRow(d)));
    });
  } else {
    const sorted = zichtbareDossiers.slice().sort((a, b) => statusRank(a) - statusRank(b));
    sorted.forEach(d => rows.appendChild(renderDossierRow(d)));
  }
  return wrap;
}

/* ---------------- Dossiers: detail ---------------- */
// AE-integratie: poortwachter vóór renderDossierDetail. Dit vangt niet enkel een klik vanuit de
// (al gefilterde) lijst, maar ook een rechtstreekse link naar een dossier-ID van de andere eenheid
// (bv. via een oude/gedeelde deep link) af — enkel de admin mag dossiers van beide eenheden openen.
function renderDossierToegang(id, session){
  const d = dossier(id);
  if (!d || !zichtbareEenhedenVoor(session).includes(d.eenheid || "recherche")){
    return el(`<div class="card" style="text-align:center;padding:48px 24px">
      <div class="section-title" style="margin-bottom:10px">Geen toegang</div>
      <div class="muted">Dit dossier bestaat niet (meer), of behoort niet tot jouw eenheid.</div>
    </div>`);
  }
  return renderDossierDetail(id);
}
function renderDossierDetail(id){
  const d = dossier(id);
  const session = getSession();
  const wrap = el(`<div>
    <button class="btn btn-ghost btn-sm" id="backBtn" style="margin-bottom:18px">&larr; Terug naar dossiers</button>
    <div class="row" style="margin-bottom:24px">
      <div>
        <div style="font-size:20px;font-weight:800">${escapeHtml(d.naam)}</div>
        <div class="muted" style="font-size:12px;margin-top:4px">${escapeHtml(d.typeDelict)}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="btn btn-ghost btn-sm" id="exportPdfBtn" title="Volledig dossier als PDF exporteren">Exporteer dossier (PDF)</button>
        ${d.opsporing ? `<span class="chip chip-opsporing">OPSPORING</span>` : ""}
        <span class="chip ${d.status === "open" ? "chip-status-open" : "chip-closed"}">${d.status.toUpperCase()}</span>
      </div>
    </div>
    <div style="display:flex;gap:6px;border-bottom:1px solid var(--border);margin-bottom:24px" id="dossierTabs"></div>
    <div id="dossierTabContent"></div>
  </div>`);

  wrap.querySelector("#backBtn").addEventListener("click", () => go("dossiers"));
  wrap.querySelector("#exportPdfBtn").addEventListener("click", () => exporteerDossierAlsPdf(d, session));

  const tabs = [
    { key: "overzicht", label: "Overzicht" },
    { key: "betrokkenen", label: "Betrokkenen" },
    { key: "voertuigen", label: "Voertuigen" },
    { key: "kaart", label: "Kaart" }
  ];
  // "tijdlijn", "documenten" en "bewijs" bestaan niet meer als aparte tabbladen; stuur oude
  // links/klikken naar het samengevoegde overzicht (documenten zitten daar al in).
  if (view.dossierTab === "tijdlijn" || view.dossierTab === "documenten" || view.dossierTab === "bewijs") view.dossierTab = "overzicht";
  const tabBar = wrap.querySelector("#dossierTabs");
  tabs.forEach(t => {
    const b = el(`<button class="navlink" style="padding:10px 14px;${view.dossierTab === t.key ? "color:var(--text);border-bottom:2px solid var(--gold)" : ""}">${t.label}</button>`);
    b.addEventListener("click", () => go("dossiers", { dossierId: id, dossierTab: t.key }));
    tabBar.appendChild(b);
  });

  const content = wrap.querySelector("#dossierTabContent");
  if (view.dossierTab === "overzicht") content.appendChild(dossierOverzichtTijdlijn(d, session));
  else if (view.dossierTab === "betrokkenen") content.appendChild(dossierBetrokkenen(d, session));
  else if (view.dossierTab === "voertuigen") content.appendChild(dossierVoertuigen(d, session));
  else if (view.dossierTab === "kaart") content.appendChild(dossierKaartTab(d, session));

  return wrap;
}

// Verzamelt alle postcodes die ergens in de chronologie van een dossier voorkomen (zowel het
// postcode-veld van een tussenkomst als de losse locaties van een OBN-verslag), telt hoe vaak
// elke postcode voorkomt, en koppelt ze aan de x/y-plekken uit assets/postcodes.js (dezelfde
// kaart/postcodebestand als de DISPATCHING/miniCAD-tool) om pins op de kaart te tonen.
// Een Bijstandsaanvraag (en TAP-dossier) heeft geen apart postcode-veld, maar typisch een rij
// met label "Postcode tussenkomst" (zie defaultRows in openResultatenForm) &mdash; die rij is wel
// een vrij label/waarde-veld, dus enkel meetellen bij een exacte labelmatch.
// Haalt de waarde van een rij op basis van een exacte labelmatch (bv. "Postcode tussenkomst",
// "Datum tussenkomst", "Tijdstip briefing" &mdash; zie defaultRows in openResultatenForm). Rijen
// zijn een vrij label/waarde-veld, dus enkel bruikbaar bij een exacte, ongewijzigde labelnaam.
function rijWaarde(doc, label){
  if (!doc.rows) return null;
  const r = doc.rows.find(r => (r.label || "").trim() === label);
  return (r && r.waarde && r.waarde.trim()) ? r.waarde.trim() : null;
}
function rijPostcode(doc){
  return rijWaarde(doc, "Postcode tussenkomst");
}
function dossierPostcodeTellingen(d){
  const telling = {};
  (d.documenten || []).forEach(doc => {
    if (doc.postcode) telling[doc.postcode] = (telling[doc.postcode] || 0) + 1;
    if (doc.locaties) doc.locaties.forEach(l => { if (l.postcode) telling[l.postcode] = (telling[l.postcode] || 0) + 1; });
    if (doc.secties) doc.secties.forEach(s => { if (s.postcode) telling[s.postcode] = (telling[s.postcode] || 0) + 1; });
    const rp = rijPostcode(doc);
    if (rp) telling[rp] = (telling[rp] || 0) + 1;
  });
  return telling;
}
// Schikt pin-labels die te dicht bij elkaar staan uit elkaar, zodat postcodes leesbaar blijven.
// De dot blijft altijd exact op zijn echte coördinaat staan; enkel het tekstlabel schuift (in een
// kleine waaier rond de dot) als er een andere pin te dichtbij staat. Moet draaien NA opname in de
// echte DOM (anders is getBoundingClientRect nog leeg) &mdash; vandaar telkens via requestAnimationFrame.
function dekonflicteerPinLabels(containerEl){
  if (!containerEl) return;
  const pins = Array.from(containerEl.querySelectorAll(".map-pin"));
  if (pins.length < 2) return;
  const info = pins.map(p => {
    const dot = p.querySelector(".map-pin-dot");
    const label = p.querySelector(".map-pin-label");
    const r = dot.getBoundingClientRect();
    return { label, cx: r.left + r.width / 2, cy: r.top + r.height / 2, eenheid: Math.max(r.width, 6) };
  });
  const gebruikt = new Set();
  info.forEach((a, i) => {
    if (gebruikt.has(i)) return;
    const minDist = a.eenheid * 3.2;
    const cluster = [a];
    gebruikt.add(i);
    info.forEach((b, j) => {
      if (i === j || gebruikt.has(j)) return;
      if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < minDist){ cluster.push(b); gebruikt.add(j); }
    });
    if (cluster.length > 1){
      const radius = a.eenheid * 2.6;
      cluster.forEach((item, idx) => {
        const hoek = (idx / cluster.length) * Math.PI * 2 - Math.PI / 2;
        const dx = Math.cos(hoek) * radius;
        const dy = Math.sin(hoek) * radius * 0.7 - radius * 0.3;
        item.label.style.setProperty("--dx", `${dx}px`);
        item.label.style.setProperty("--dy", `${dy}px`);
      });
    }
  });
}
// Idem als centreerOpPins() verderop bij de grote, interactieve kaart-tab, maar dan voor deze
// kleine, niet-interactieve minikaart: pant de inhoud verticaal zodat het midden van de
// postcode-pins van dit dossier in beeld komt, in plaats van gewoon de (vaak grotendeels lege)
// hele kaart te tonen op een te klein formaat.
function centreerCompacteKaart(wrapEl, d){
  if (!wrapEl) return;
  const inner = wrapEl.querySelector(".dossier-map-inner-sm");
  if (!inner) return;
  const telling = dossierPostcodeTellingen(d);
  const plekken = window.POSTCODE_PLEKKEN || {};
  const gekend = Object.keys(telling).filter(pc => plekken[pc]);
  let ty = 0;
  if (gekend.length){
    const ys = gekend.map(pc => plekken[pc].y);
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const vh = wrapEl.clientHeight;
    const ih = inner.offsetHeight || vh;
    ty = vh / 2 - cy * ih;
    const minTy = Math.min(0, vh - ih);
    ty = Math.max(minTy, Math.min(0, ty));
  }
  inner.style.transform = `translate(0, ${ty}px)`;
}
// Compacte kaart (enkel pins, geen legende) voor naast de chronologie in het Overzicht.
function dossierKaartCompactHtml(d){
  const telling = dossierPostcodeTellingen(d);
  const postcodes = Object.keys(telling);
  const plekken = window.POSTCODE_PLEKKEN || {};
  const gekend = postcodes.filter(pc => plekken[pc]);
  if (!postcodes.length){
    return `<div class="card"><div class="section-title">Kaart</div><div class="muted" style="font-size:13px">Nog geen postcodes geregistreerd in dit dossier.</div></div>`;
  }
  const pinsHtml = gekend.map(pc => `
    <div class="map-pin" style="left:${plekken[pc].x * 100}%;top:${plekken[pc].y * 100}%" title="Postcode ${pc} &middot; ${telling[pc]}x in dit dossier">
      <div class="map-pin-inner">
        <div class="map-pin-dot"></div>
        <div class="map-pin-label">${pc}</div>
      </div>
    </div>`).join("");
  return `
    <div class="card">
      <div class="section-title">Kaart</div>
      <div class="dossier-map-wrap dossier-map-wrap-sm">
        <div class="dossier-map-inner-sm">
          <img src="assets/kaart.jpg" alt="Kaart" class="dossier-map-img" width="3000" height="4500">
          ${pinsHtml}
        </div>
      </div>
      <div class="hint" style="margin-top:10px">Zie tab &ldquo;Kaart&rdquo; voor details per locatie.</div>
    </div>`;
}
// Grote, interactieve kaart (eigen tab): klik op een pin toont de documenten die aan die
// postcode gekoppeld zijn (herbruikt docRow, zodat je meteen kan doorklikken naar het document).
function dossierKaartTab(d, session){
  const telling = dossierPostcodeTellingen(d);
  const postcodes = Object.keys(telling).sort();
  const plekken = window.POSTCODE_PLEKKEN || {};
  const gekend = postcodes.filter(pc => plekken[pc]);
  const ongekend = postcodes.filter(pc => !plekken[pc]);
  if (!postcodes.length){
    return el(`<div class="muted" style="font-size:13px">Nog geen postcodes geregistreerd in dit dossier &mdash; voeg een OBN-, CSI- of GO-verslag toe met een locatie/postcode.</div>`);
  }
  const wrap = el(`<div>
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start">
      <div class="dossier-map-viewport" id="kaartViewport">
        <div class="dossier-map-inner" id="kaartInner">
          <img src="assets/kaart.jpg" alt="Kaart" class="dossier-map-img" width="3000" height="4500">
        </div>
        <div class="map-zoom-controls">
          <div class="map-zoom-btn" id="kaartZoomIn" title="Inzoomen">+</div>
          <div class="map-zoom-btn" id="kaartZoomOut" title="Uitzoomen">&minus;</div>
          <div class="map-zoom-btn" id="kaartZoomReset" title="Reset">&#8634;</div>
        </div>
        <div class="map-zoom-hint">Scrollen of +/&minus; om te zoomen &middot; sleep om te verschuiven</div>
      </div>
      <div style="flex:1;min-width:260px">
        <div class="hint" style="margin-bottom:10px">Klik op een pin op de kaart voor de gekoppelde documenten</div>
        <div id="kaartUitleg"></div>
        ${ongekend.length ? `<div class="hint" style="margin-top:14px">${ongekend.length} postcode(s) niet gevonden op de kaart: ${ongekend.join(", ")}.</div>` : ""}
      </div>
    </div>
  </div>`);
  const viewport = wrap.querySelector("#kaartViewport");
  const inner = wrap.querySelector("#kaartInner");
  const uitlegWrap = wrap.querySelector("#kaartUitleg");
  function docsVoorPostcode(pc){
    return (d.documenten || []).filter(doc => doc.postcode === pc || (doc.locaties && doc.locaties.some(l => l.postcode === pc)) || (doc.secties && doc.secties.some(s => s.postcode === pc)) || rijPostcode(doc) === pc);
  }
  // Toont meteen de inhoud die specifiek over deze postcode gaat (de tekst/foto's van die
  // locatie of sectie, of de bevindingen bij een tussenkomst), in plaats van enkel een kaartje
  // dat je dan nog moet openklikken. Een link onderaan laat nog toe het volledige document te
  // bekijken (bv. voor aanwezigen, sporen/inbeslagname, andere locaties in hetzelfde verslag).
  function postcodeInhoudHtml(doc, pc){
    if (doc.locaties){
      return doc.locaties.filter(l => l.postcode === pc).map(l => `
        <div style="margin-bottom:10px">
          <div class="muted" style="font-size:11px;margin-bottom:3px">${l.datum || ""} ${l.tijd || ""}</div>
          <div class="verslag-tekst">${renderSectieTekst(l.tekst) || `<span class="muted">Geen tekst ingevuld.</span>`}</div>
          ${fotosGalerijHtml(l.foto_s, "")}
        </div>`).join("");
    }
    if (doc.secties){
      return doc.secties.filter(s => s.postcode === pc).map(s => `
        <div style="margin-bottom:10px">
          ${s.kop ? `<div style="font-weight:600;font-size:13px;margin-bottom:3px">${escapeHtml(s.kop)}</div>` : ""}
          <div class="verslag-tekst">${renderSectieTekst(s.tekst) || `<span class="muted">Geen tekst ingevuld.</span>`}</div>
          ${fotosGalerijHtml(s.fotos, "")}
        </div>`).join("");
    }
    if (doc.postcode === pc){
      const rowsHtml = (doc.rows || []).filter(r => r.label || r.waarde).map(r => `<div style="font-size:13px;margin-bottom:2px"><strong>${escapeHtml(r.label)}</strong>${r.label && r.waarde ? " &mdash; " : ""}${escapeHtml(r.waarde)}</div>`).join("");
      return `
        <div style="margin-bottom:10px">
          <div class="verslag-tekst">${renderSectieTekst(doc.bevindingen) || `<span class="muted">Geen bevindingen ingevuld.</span>`}</div>
          ${fotosGalerijHtml(doc.foto_s, "")}
          ${rowsHtml ? `<div style="margin-top:8px">${rowsHtml}</div>` : ""}
        </div>`;
    }
    if (rijPostcode(doc) === pc){
      const rowsHtml = (doc.rows || []).filter(r => r.label || r.waarde).map(r => `<div style="font-size:13px;margin-bottom:2px"><strong>${escapeHtml(r.label)}</strong>${r.label && r.waarde ? " &mdash; " : ""}${escapeHtml(r.waarde)}</div>`).join("");
      return `
        <div style="margin-bottom:10px">
          ${doc.reden ? `<div class="verslag-tekst">${renderSectieTekst(doc.reden)}</div>` : ""}
          ${rowsHtml ? `<div style="margin-top:8px">${rowsHtml}</div>` : ""}
        </div>`;
    }
    return "";
  }
  function toonUitleg(pc){
    inner.querySelectorAll(".map-pin").forEach(p => p.classList.toggle("map-pin-active", p.dataset.pc === pc));
    uitlegWrap.innerHTML = "";
    const titel = el(`<div class="section-title" style="margin-bottom:10px">Postcode ${pc} &middot; ${telling[pc]} document(en)</div>`);
    uitlegWrap.appendChild(titel);
    const docs = docsVoorPostcode(pc);
    if (!docs.length){
      uitlegWrap.appendChild(el(`<div class="muted" style="font-size:13px">Geen documenten gekoppeld.</div>`));
      return;
    }
    docs.forEach(doc => {
      const kaart = el(`<div class="card" style="margin-bottom:8px">
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
          <span class="chip ${docTypeChipClass(doc.type)}">${doc.type}</span>
          <span class="muted" style="font-size:11px">${doc.datum || ""} &middot; ${doc.auteur || ""}</span>
        </div>
        ${postcodeInhoudHtml(doc, pc)}
        <div class="hint doc-open-link" style="cursor:pointer;margin-top:4px">Volledig document openen &rarr;</div>
      </div>`);
      kaart.querySelector(".doc-open-link").addEventListener("click", () => openDocDetail(doc, d, session));
      wireFotosGalerij(kaart);
      uitlegWrap.appendChild(kaart);
    });
  }
  gekend.forEach(pc => {
    const pin = el(`<div class="map-pin map-pin-clickable" data-pc="${pc}" style="left:${plekken[pc].x * 100}%;top:${plekken[pc].y * 100}%" title="Postcode ${pc}">
      <div class="map-pin-inner">
        <div class="map-pin-dot"></div>
        <div class="map-pin-label">${pc}</div>
      </div>
    </div>`);
    pin.addEventListener("click", () => toonUitleg(pc));
    inner.appendChild(pin);
  });
  if (gekend.length) toonUitleg(gekend[0]);
  requestAnimationFrame(() => { centreerOpPins(); dekonflicteerPinLabels(inner); });

  // --- Zoom & pan op de kaart-viewport ---
  let scale = 1, tx = 0, ty = 0;
  const MIN_SCALE = 1, MAX_SCALE = 5;
  function clamp(){
    const vw = viewport.clientWidth, vh = viewport.clientHeight;
    const iw = vw * scale, ih = (inner.offsetHeight || vh) * scale;
    const minTx = Math.min(0, vw - iw);
    const minTy = Math.min(0, vh - ih);
    tx = Math.max(minTx, Math.min(0, tx));
    ty = Math.max(minTy, Math.min(0, ty));
  }
  function pasPinSchaalAan(){
    // De kaart zelf schaalt 1:1 mee met de zoom; de pins zouden daardoor torenhoog en overlappend
    // worden. Daarom krijgen pins een gedempte tegen-schaling: ze groeien wel een beetje mee bij het
    // inzoomen (zodat het zoomen voelbaar blijft), maar veel minder dan de kaart zelf.
    const pinFactor = 1 / Math.sqrt(scale);
    inner.querySelectorAll(".map-pin-inner").forEach(p => { p.style.transform = `scale(${pinFactor})`; });
  }
  function apply(){
    clamp();
    inner.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    pasPinSchaalAan();
  }
  // Opent/herstelt de kaart niet op de linkerbovenhoek van de afbeelding, maar gecentreerd op de
  // postcode-pins van dit dossier (het gemiddelde van de verst uiteenliggende pins), zodat je
  // meteen ziet waar het dossier zich afspeelt in plaats van eerst te moeten zoeken/verslepen.
  function centreerOpPins(){
    scale = 1; tx = 0; ty = 0;
    if (gekend.length){
      const xs = gekend.map(pc => plekken[pc].x);
      const ys = gekend.map(pc => plekken[pc].y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const vw = viewport.clientWidth, vh = viewport.clientHeight;
      const ih = inner.offsetHeight || vh;
      tx = vw / 2 - cx * vw;
      ty = vh / 2 - cy * ih;
    }
    apply();
  }
  function zoomAt(clientX, clientY, factor){
    const rect = viewport.getBoundingClientRect();
    const px = clientX - rect.left, py = clientY - rect.top;
    const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * factor));
    if (newScale === scale) return;
    const ratio = newScale / scale;
    tx = px - (px - tx) * ratio;
    ty = py - (py - ty) * ratio;
    scale = newScale;
    apply();
  }
  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    zoomAt(e.clientX, e.clientY, factor);
  }, { passive: false });
  wrap.querySelector("#kaartZoomIn").addEventListener("click", () => {
    const r = viewport.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.3);
  });
  wrap.querySelector("#kaartZoomOut").addEventListener("click", () => {
    const r = viewport.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.3);
  });
  wrap.querySelector("#kaartZoomReset").addEventListener("click", () => {
    centreerOpPins();
  });
  let panning = false, startX = 0, startY = 0, startTx = 0, startTy = 0;
  viewport.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".map-pin-clickable, .map-zoom-btn")) return;
    panning = true;
    startX = e.clientX; startY = e.clientY; startTx = tx; startTy = ty;
    viewport.classList.add("panning");
    viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener("pointermove", (e) => {
    if (!panning) return;
    tx = startTx + (e.clientX - startX);
    ty = startTy + (e.clientY - startY);
    apply();
  });
  function stopPan(){
    panning = false;
    viewport.classList.remove("panning");
  }
  viewport.addEventListener("pointerup", stopPan);
  viewport.addEventListener("pointercancel", stopPan);
  viewport.addEventListener("dblclick", (e) => {
    if (e.target.closest(".map-pin-clickable, .map-zoom-btn")) return;
    centreerOpPins();
  });
  return wrap;
}
function dossierOverzichtTijdlijn(d, session){
  // AE-dossiers hebben hun eigen documenttype "Briefing" (zie getAvailableDocTypes), los van de
  // Recherche-documenttypes (OBN/CSI/GO-verslagen, Bijstandsaanvragen, TAP-dossier, ...). De
  // tijdlijn zelf (dossierTijdlijn) is generiek en werkt voor beide eenheden.
  const isAE = (d.eenheid || "recherche") === "ae";
  const wrap = el(`<div>
    <div class="row" style="margin-bottom:0">
      <div></div>
      ${magDossierBewerken(d, session) ? `<button class="btn btn-ghost btn-sm" id="editOverzichtBtn" style="margin-bottom:16px">Bewerken</button>` : ""}
    </div>
    <div class="card" style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:22px;margin-bottom:20px">
      <div><div class="hint" style="text-transform:uppercase;font-weight:700">Type delict</div><div style="margin-top:4px">${escapeHtml(d.typeDelict)}</div></div>
      <div><div class="hint" style="text-transform:uppercase;font-weight:700">Status</div><div style="margin-top:4px;color:${d.status === "open" ? "var(--green)" : "var(--muted)"}">${d.status === "open" ? "Open" : "Gesloten"}</div></div>
      <div><div class="hint" style="text-transform:uppercase;font-weight:700">Verantwoordelijke</div><div style="margin-top:4px">${d.verantwoordelijke}</div></div>
      <div><div class="hint" style="text-transform:uppercase;font-weight:700">Datum geopend</div><div style="margin-top:4px">${d.datumGeopend}</div></div>
    </div>
    <div class="card" style="margin-bottom:20px"><div class="section-title">Samenvatting</div><div class="muted verslag-tekst">${renderSectieTekst(d.samenvatting)}</div></div>
    <div id="actiesEmbed"></div>
    <div style="display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap">
      <div style="flex:2;min-width:300px">
        ${isAE ? `
        <div class="row" style="margin-bottom:16px"><div class="section-title" style="margin:0">Documenten</div></div>
        ${ontvangenBijstandHtml(d)}
        ` : ""}
        <div class="row" style="margin-bottom:16px">
          <div class="section-title" style="margin:0">Chronologisch verloop</div>
          ${session ? `<button class="btn btn-gold btn-sm" id="addDocBtn">+ Document toevoegen</button>` : ""}
        </div>
        <div id="tijdlijnEmbed" class="tijdlijn-scroll-box"></div>
      </div>
      <div style="flex:1;min-width:220px">${dossierKaartCompactHtml(d)}</div>
    </div>
  </div>`);
  const editBtn = wrap.querySelector("#editOverzichtBtn");
  if (editBtn) editBtn.addEventListener("click", () => openOverzichtForm(d));
  const addDocBtn = wrap.querySelector("#addDocBtn");
  if (addDocBtn) addDocBtn.addEventListener("click", () => openDocTypePicker(d, session));
  if (isAE) wireOntvangenBijstandKnoppen(wrap, session);
  renderActiesCard(wrap.querySelector("#actiesEmbed"), d, session);
  const tijdlijnEmbed = wrap.querySelector("#tijdlijnEmbed");
  if (tijdlijnEmbed) tijdlijnEmbed.appendChild(dossierTijdlijn(d, session, false));
  requestAnimationFrame(() => {
    const kaartWrapSm = wrap.querySelector(".dossier-map-wrap-sm");
    centreerCompacteKaart(kaartWrapSm, d);
    dekonflicteerPinLabels(kaartWrapSm);
  });
  return wrap;
}

// Takenlijst / openstaande acties voor dit dossier &mdash; tussen Samenvatting en het chronologisch
// verloop. Elke leiding (dus niet enkel een admin, in tegenstelling tot de rest van de
// dossierbewerking) mag acties toevoegen/verwijderen of aan iemand toewijzen; een actie afvinken
// mag door eender welke leiding, of door het toegewezen lid zelf voor zijn eigen actie &mdash;
// gewone leden (rol "lid") zien de lijst enkel.
function renderActiesCard(container, d, session){
  const canBeheer = heeftRol(session, ["leiding", "hoofdrechercheur"]) || isAdmin(session);
  // Zie openSimpleDocForm hierboven: dit kaartje kan een tijdje zichtbaar blijven (bv. terwijl
  // iemand een nieuwe actie staat te typen) zonder dat de hele pagina opnieuw rendert, dus bij
  // elke mutatie hieronder altijd het live dossier via zijn ID opnieuw opzoeken.
  const dossierId = d.id;
  let toonVoltooid = false;
  function render_(){
    const acties = d.acties || [];
    const open = acties.filter(a => !a.voltooid);
    const voltooid = acties.filter(a => a.voltooid);
    const lijst = toonVoltooid ? acties : open;
    const rijenHtml = lijst.length ? lijst.map(a => {
      const toegewezenLid = a.toegewezenId ? db.members.find(m => m.id === a.toegewezenId) : null;
      const magAfvinken = canBeheer || (toegewezenLid && session && session.id === toegewezenLid.id);
      return `
        <div class="actie-row ${a.voltooid ? "is-voltooid" : ""}">
          <label class="actie-checkbox">
            <input type="checkbox" class="actie-check" data-id="${a.id}" ${a.voltooid ? "checked" : ""} ${magAfvinken ? "" : "disabled"}>
            <span class="actie-checkbox-box"></span>
          </label>
          <div class="actie-row-body">
            <div class="actie-row-tekst">${escapeHtml(a.tekst)}</div>
            <div class="actie-row-meta">
              <span class="chip chip-muted-light">${toegewezenLid ? naamMetCallsign(toegewezenLid) : "Niet toegewezen"}</span>
              <span class="muted">toegevoegd door ${a.aangemaaktDoor}</span>
            </div>
          </div>
          ${canBeheer ? `<span class="actie-del" data-id="${a.id}">Verwijderen</span>` : ""}
        </div>`;
    }).join("") : `<div class="muted" style="font-size:13px;padding:4px 0">Geen openstaande acties.</div>`;

    container.innerHTML = `
      <div class="card" style="margin-bottom:20px">
        <div class="row" style="margin-bottom:14px">
          <div class="section-title" style="margin:0">Takenlijst ${open.length ? `<span class="chip chip-gold" style="margin-left:8px;vertical-align:middle">${open.length} openstaand</span>` : ""}</div>
          ${voltooid.length ? `<span class="hint" id="toggleVoltooid" style="cursor:pointer;text-decoration:underline">${toonVoltooid ? "Verberg voltooide" : "Toon voltooide (" + voltooid.length + ")"}</span>` : ""}
        </div>
        <div id="actiesRijen" class="acties-lijst">${rijenHtml}</div>
        ${canBeheer ? `
        <div class="acties-toolbar">
          <input id="fNieuweActie" placeholder="Nieuwe actie toevoegen...">
          <select id="fActieToegewezen">
            <option value="">&mdash; niemand &mdash;</option>
            ${zichtbareLeden().filter(m => m.status === "Actief" && toewijzingenVoorEenheid(m, d.eenheid || "recherche").length > 0).map(m => `<option value="${m.id}">${escapeHtml(m.naam)}</option>`).join("")}
          </select>
          <button class="btn btn-gold btn-sm" id="addActieBtn">+ Toevoegen</button>
        </div>` : ""}
      </div>
    `;
    wire();
  }
  function wire(){
    const toggleBtn = container.querySelector("#toggleVoltooid");
    if (toggleBtn) toggleBtn.addEventListener("click", () => { toonVoltooid = !toonVoltooid; render_(); });
    container.querySelectorAll(".actie-check").forEach(cb => cb.addEventListener("change", (e) => {
      const liveDossierObj = vindLeefDossier(dossierId);
      if (!liveDossierObj){ render(); return; }
      const a = (liveDossierObj.acties || []).find(x => x.id === e.target.dataset.id);
      if (!a) return;
      a.voltooid = e.target.checked;
      logActiviteit(session, `Actie ${a.voltooid ? "afgevinkt" : "heropend"}: "${a.tekst}"`, liveDossierObj.naam);
      DB.save(db);
      render_();
    }));
    container.querySelectorAll(".actie-del").forEach(btn => btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      confirmModal("Deze actie verwijderen?", () => {
        const liveDossierObj = vindLeefDossier(dossierId);
        if (!liveDossierObj){ render(); return; }
        const a = (liveDossierObj.acties || []).find(x => x.id === id);
        liveDossierObj.acties = (liveDossierObj.acties || []).filter(x => x.id !== id);
        logActiviteit(session, `Actie verwijderd: "${a ? a.tekst : ""}"`, liveDossierObj.naam);
        DB.save(db);
        render_();
      });
    }));
    const addBtn = container.querySelector("#addActieBtn");
    if (addBtn) addBtn.addEventListener("click", () => {
      const input = container.querySelector("#fNieuweActie");
      const tekst = input.value.trim();
      if (!tekst){ alert("Vul een omschrijving in."); return; }
      const liveDossierObj = vindLeefDossier(dossierId);
      if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); render(); return; }
      const toegewezenRaw = container.querySelector("#fActieToegewezen").value;
      if (!liveDossierObj.acties) liveDossierObj.acties = [];
      liveDossierObj.acties.push({
        id: "act" + (db.nextActieId++),
        tekst,
        voltooid: false,
        toegewezenId: toegewezenRaw ? +toegewezenRaw : null,
        aangemaaktDoor: session.naam,
        aangemaaktOp: nuAlsDatum()
      });
      logActiviteit(session, `Actie toegevoegd: "${tekst}"`, liveDossierObj.naam);
      DB.save(db);
      render_();
    });
  }
  render_();
}

function slugifyDossierNaam(naam){
  let base = naam.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "dossier";
  let slug = base, n = 2;
  while (db.dossiers.some(x => x.id === slug)){ slug = base + "-" + n; n++; }
  return slug;
}

function openOverzichtForm(d){
  const isNew = !d;
  // Zie openSimpleDocForm verderop: enkel het ID bewaren, bij opslaan/verwijderen altijd live opzoeken.
  const dossierId = d ? d.id : null;
  const obj = d || { id: null, naam: "", typeDelict: "", status: "open", verantwoordelijke: "", datumGeopend: "", samenvatting: "", opsporing: false, eenheid: (eenhedenVan(getSession())[0] || "recherche"), betrokkenen: [], voertuigen: [], documenten: [], acties: [] };
  openModal(`
    <div class="modal-head"><h2>${isNew ? "Nieuw dossier" : "Dossier bewerken"}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Eenheid</label>
      <select id="fEenheid">
        <option value="recherche" ${(obj.eenheid || "recherche") === "recherche" ? "selected" : ""}>Recherche</option>
        <option value="ae" ${obj.eenheid === "ae" ? "selected" : ""}>AE</option>
      </select>
    </div>
    <div class="field"><label>Naam dossier</label><input id="fNaam" value="${escapeHtml(obj.naam)}"></div>
    <div class="field"><label>Type delict</label><input id="fType" value="${escapeHtml(obj.typeDelict)}"></div>
    <div class="field"><label>Status</label>
      <select id="fStatus">
        <option value="open" ${obj.status === "open" ? "selected" : ""}>Open</option>
        <option value="gesloten" ${obj.status === "gesloten" ? "selected" : ""}>Gesloten</option>
      </select>
    </div>
    <div class="field"><label>Verantwoordelijke</label><input id="fVerantw" value="${obj.verantwoordelijke}"></div>
    <div class="field"><label>Datum geopend</label><input class="mono" id="fDatum" value="${obj.datumGeopend}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
    <div class="field"><label>Samenvatting</label>
      <div class="quill-fSamenv"></div>
      <textarea id="fSamenv" rows="4" style="resize:vertical">${obj.samenvatting}</textarea>
    </div>
    <div class="field">
      <label style="font-size:13px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fOpsporing" ${obj.opsporing ? "checked" : ""}> Actieve opsporing &mdash; dossier krijgt een OPSPORING-badge en staat bovenaan de lijst</label>
    </div>
    <div style="display:flex;gap:10px;margin-top:10px">
      <button class="btn btn-gold" id="saveOverzicht">Opslaan</button>
      ${!isNew ? `<button class="btn btn-danger" id="deleteDossier">Dossier verwijderen</button>` : ""}
    </div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  document.getElementById("fDatum").addEventListener("input", (e) => { e.target.value = fmtDateInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, datumIsGeldig); });
  wireVeldQuillEditor(document.getElementById("modal-root"), ".quill-fSamenv", "#fSamenv");
  document.getElementById("saveOverzicht").addEventListener("click", () => {
    const naam = document.getElementById("fNaam").value.trim();
    if (!naam){ alert("Vul een naam in."); return; }
    const typeDelict = document.getElementById("fType").value.trim();
    const status = document.getElementById("fStatus").value;
    const verantwoordelijke = document.getElementById("fVerantw").value.trim();
    const datumGeopend = document.getElementById("fDatum").value.trim();
    const samenvatting = sectieTekstTrim(document.getElementById("fSamenv").value);
    const opsporing = document.getElementById("fOpsporing").checked;
    const eenheid = document.getElementById("fEenheid").value;
    if (!datumIsGeldig(datumGeopend)){ alert("Datum geopend is geen geldige datum (DD/MM/JJJJ)."); return; }
    if (isNew){
      db.dossiers.push({
        id: slugifyDossierNaam(naam), naam, typeDelict, status, verantwoordelijke, datumGeopend, samenvatting, opsporing, eenheid,
        betrokkenen: [], voertuigen: [], documenten: [], acties: []
      });
      logActiviteit(getSession(), `Dossier aangemaakt: "${naam}"`, naam);
    } else {
      const liveObj = vindLeefDossier(dossierId);
      if (!liveObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      liveObj.naam = naam; liveObj.typeDelict = typeDelict; liveObj.status = status;
      liveObj.verantwoordelijke = verantwoordelijke; liveObj.datumGeopend = datumGeopend; liveObj.samenvatting = samenvatting;
      liveObj.opsporing = opsporing; liveObj.eenheid = eenheid;
    }
    DB.save(db);
    closeModal();
    if (isNew) go("dossiers"); else render();
  });
  if (!isNew){
    document.getElementById("deleteDossier").addEventListener("click", () => {
      confirmModal(`Dossier "${escapeHtml(obj.naam)}" volledig verwijderen? Dit kan niet ongedaan gemaakt worden.`, () => {
        const liveObj = vindLeefDossier(dossierId);
        if (!liveObj){ go("dossiers"); return; }
        fotoIdsVanDossier(liveObj).forEach(verwijderFoto);
        db.dossiers = db.dossiers.filter(x => x.id !== dossierId);
        logActiviteit(getSession(), `Dossier verwijderd: "${liveObj.naam}"`, liveObj.naam);
        DB.save(db);
        go("dossiers");
      });
    });
  }
}

// --- Gelezen/ongelezen per document, en een kant-en-klare Discord-meldingstekst voor admins ---
function isDocOngelezen(doc, session){
  return !!session && Array.isArray(doc.gezienDoor) && !doc.gezienDoor.includes(session.id);
}
function markDocAlsGelezen(doc, session){
  if (!session) return;
  if (!Array.isArray(doc.gezienDoor)) doc.gezienDoor = [];
  if (!doc.gezienDoor.includes(session.id)){
    doc.gezienDoor.push(session.id);
    DB.save(db);
    render();
  }
}
function docTitelKort(doc){
  if (doc.titel) return doc.titel;
  if (doc.locaties) return `${doc.type} &ndash; ${doc.locaties.length} locatie(s)`;
  if (doc.tijdstippen) return `${doc.type} &ndash; postcode ${doc.postcode || "?"}`;
  return doc.type;
}
// Datum (+ tijdstip, met "om" ertussen) voor in een documentweergave &mdash; enkel "om UU:MM" als er
// effectief een tijdstip is.
function datumTijdHtml(doc){
  return doc.tijd ? `${doc.datum} om ${doc.tijd}` : doc.datum;
}
// De extra, vaste secties van een Bijstandsaanvraag (reden/context, info over de verdachten,
// beschrijving van het pand, dossierbeheerder(s)) &mdash; herbruikt in zowel de documentweergave
// als de PDF-export, zodat beide altijd dezelfde opbouw tonen.
function bijstandExtraHtml(doc){
  if (doc.type !== "Bijstandsaanvraag") return "";
  const blok = (label, tekst, fotoIds) => (tekst || (fotoIds && fotoIds.length)) ? `
    <div class="pv-loc">
      <div class="lbl">${label}</div>
      ${tekst ? `<div class="verslag-tekst" style="margin-top:8px">${renderSectieTekst(tekst)}</div>` : ""}
      ${fotosGalerijHtml(fotoIds, "margin-top:10px")}
    </div>` : "";
  return [
    blok("Reden / context &amp; omschrijving opdracht", doc.reden),
    blok("Informatie verdachten", doc.verdachtenInfo, doc.verdachtenFotos),
    blok("Beschrijving van het pand", doc.pand, doc.pandFotos),
    blok("Dossierbeheerder(s)", doc.dossierbeheerders)
  ].join("");
}
// --- Bijstandsaanvraag &rarr; AE: versturen, status, accepteren/afwijzen ---------------------
// Een Bijstandsaanvraag blijft een gewoon document in het LRD-dossier; pas wanneer de recherche
// "Versturen naar AE" klikt, wordt hij zichtbaar in de meldingenlijst van AE-leiding (zie
// openstaandeBijstandsmeldingen/renderMeldingen). Zolang hij nog niet verstuurd is, verandert er
// dus niets aan het bestaande gedrag van dit documenttype.
function aeStatusChipHtml(doc){
  if (!doc.verstuurdNaarAE) return "";
  if (doc.aeStatus === "geaccepteerd") return `<span class="chip chip-status-open" title="${doc.aeBeslissingDoor ? "Geaccepteerd door " + doc.aeBeslissingDoor : ""}">AE: Geaccepteerd</span>`;
  if (doc.aeStatus === "afgewezen") return `<span class="chip chip-wanted" title="${doc.aeBeslissingDoor ? "Afgewezen door " + doc.aeBeslissingDoor : ""}">AE: Afgewezen</span>`;
  return `<span class="chip chip-open">AE: In behandeling</span>`;
}
// Stuurt een Bijstandsaanvraag door naar AE: vanaf dan verschijnt hij in de meldingenlijst van
// AE-leiding (zie openstaandeBijstandsmeldingen). Blijft beperkt tot wie dit document ook mag
// bewerken (zelfde canEdit als de rest van dit documenttype).
function verstuurBijstandsaanvraagNaarAE(doc, dossierObj, session){
  const live = vindLeefDoc(dossierObj.id, doc.id);
  if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); render(); return; }
  if (!magDocBewerken(live.doc, session, live.dossierObj.eenheid)) return;
  live.doc.verstuurdNaarAE = true;
  live.doc.verstuurdOp = nuAlsDatum();
  live.doc.aeStatus = "in_behandeling";
  logActiviteit(session, "Bijstandsaanvraag verstuurd naar AE", live.dossierObj.naam);
  DB.save(db);
  render();
}
// Alle Bijstandsaanvragen die verstuurd zijn naar AE en nog "in_behandeling" staan, over alle
// LRD-dossiers heen &mdash; de bron voor de "Meldingen"-tab van AE. Geeft telkens zowel het
// document als het (levende) dossier terug.
function openstaandeBijstandsmeldingen(){
  const out = [];
  db.dossiers.forEach(d => {
    if ((d.eenheid || "recherche") !== "recherche") return;
    (d.documenten || []).forEach(doc => {
      if (doc.type === "Bijstandsaanvraag" && doc.verstuurdNaarAE && (doc.aeStatus || "in_behandeling") === "in_behandeling"){
        out.push({ doc, dossierObj: d });
      }
    });
  });
  return sortChronologisch(out, x => x.doc.verstuurdOp || x.doc.datum, () => "").reverse();
}
// Zelfde, maar de al behandelde (geaccepteerd/afgewezen) aanvragen &mdash; voor het "Eerder
// behandeld"-overzicht in de Meldingen-tab.
function behandeldeBijstandsmeldingen(){
  const out = [];
  db.dossiers.forEach(d => {
    if ((d.eenheid || "recherche") !== "recherche") return;
    (d.documenten || []).forEach(doc => {
      if (doc.type === "Bijstandsaanvraag" && doc.verstuurdNaarAE && doc.aeStatus && doc.aeStatus !== "in_behandeling"){
        out.push({ doc, dossierObj: d });
      }
    });
  });
  return sortChronologisch(out, x => x.doc.aeBeslissingOp || x.doc.datum, () => "").reverse();
}
// Accepteren: hergebruikt het al gekoppelde AE-dossier van dit LRD-dossier (gekoppeldAeDossierId)
// als dat er al is &mdash; bv. een tweede bijstandsaanvraag binnen hetzelfde dossier komt dus NIET
// in een apart AE-dossier terecht, maar wordt toegevoegd aan hetzelfde. Is er nog geen gekoppeld
// AE-dossier, dan wordt er één aangemaakt met dezelfde naam als het LRD-dossier. De inhoud van de
// aanvraag zelf wordt niet gekopieerd: enkel een verwijzing (lrdDossierId/lrdDocId) wordt
// opgeslagen, zodat AE altijd de actuele/live versie te zien krijgt (incl. latere aanvullingen).
function accepteerBijstandsaanvraag(doc, dossierObj, session){
  if (!eenhedenMetLeidingVan(session).includes("ae") && !isAdmin(session)) return;
  const live = vindLeefDoc(dossierObj.id, doc.id);
  if (!live){ alert("Deze aanvraag bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); render(); return; }
  const liveDoc = live.doc, liveDossier = live.dossierObj;
  let aeDossier = liveDossier.gekoppeldAeDossierId
    ? db.dossiers.find(x => x.id === liveDossier.gekoppeldAeDossierId && (x.eenheid || "recherche") === "ae")
    : null;
  if (!aeDossier){
    aeDossier = {
      id: slugifyDossierNaam(liveDossier.naam), naam: liveDossier.naam, typeDelict: liveDossier.typeDelict || "",
      status: "open", verantwoordelijke: "", datumGeopend: nuAlsDatum(), samenvatting: "",
      opsporing: !!liveDossier.opsporing, eenheid: "ae",
      betrokkenen: [], voertuigen: [], documenten: [], acties: [],
      ontvangenBijstandsaanvragen: []
    };
    db.dossiers.push(aeDossier);
    liveDossier.gekoppeldAeDossierId = aeDossier.id;
  } else if (aeDossier.status === "gesloten"){
    // Het AE-dossier was al afgesloten, maar de Recherche dient een nieuwe bijstandsaanvraag in
    // binnen hetzelfde (gekoppelde) dossier &mdash; dat dossier is dus terug actief, dus wordt het
    // AE-dossier automatisch heropend in plaats van stilzwijgend gesloten te blijven.
    aeDossier.status = "open";
    logActiviteit(session, `AE-dossier "${aeDossier.naam}" automatisch heropend (nieuwe bijstandsaanvraag)`, liveDossier.naam);
  }
  if (!aeDossier.ontvangenBijstandsaanvragen) aeDossier.ontvangenBijstandsaanvragen = [];
  if (!aeDossier.ontvangenBijstandsaanvragen.some(x => x.lrdDossierId === liveDossier.id && x.lrdDocId === liveDoc.id)){
    aeDossier.ontvangenBijstandsaanvragen.push({ lrdDossierId: liveDossier.id, lrdDocId: liveDoc.id, ontvangenOp: nuAlsDatum() });
  }
  liveDoc.aeStatus = "geaccepteerd";
  liveDoc.aeDossierId = aeDossier.id;
  liveDoc.aeBeslissingDoor = session.naam;
  liveDoc.aeBeslissingOp = nuAlsDatum();
  logActiviteit(session, `Bijstandsaanvraag geaccepteerd &mdash; AE-dossier "${aeDossier.naam}"`, liveDossier.naam);
  // Meteen een agendapunt klaarzetten voor de tussenkomst zelf, zodat die niet apart nog
  // ingepland moet worden &mdash; datum/tijdstip komen van de ingevulde rijen als die geldig zijn,
  // anders vallen we terug op de datum/tijd van de aanvraag zelf. Zichtbaar voor beide eenheden,
  // want het is een gezamenlijke tussenkomst (LRD-dossier + AE-uitvoering).
  if (!db.agenda) db.agenda = [];
  const agendaDatum = (() => {
    const w = rijWaarde(liveDoc, "Datum tussenkomst");
    if (w && datumIsGeldig(w)) return w;
    return datumIsGeldig(liveDoc.datum) ? liveDoc.datum : "";
  })();
  const agendaTijd = (() => { const w = rijWaarde(liveDoc, "Tijdstip briefing"); return w && tijdIsGeldig(w) ? w : (liveDoc.tijd || ""); })();
  db.agenda.push({
    id: genereerAgendaId(), type: "Operatie", titel: `Bijstand AE &mdash; ${aeDossier.naam}`,
    datum: agendaDatum, tijd: agendaTijd, omschrijving: liveDoc.reden || "", organisator: liveDoc.dossierbeheerders || "",
    dossierId: aeDossier.id, scope: "beide", status: "goedgekeurd", aanwezigheid: {},
    aangemaaktDoor: session.naam, aangemaaktOp: nuAlsDatum()
  });
  logActiviteit(session, `Agendapunt aangemaakt voor bijstand &mdash; AE-dossier "${aeDossier.naam}"`, liveDossier.naam);
  DB.save(db);
  render();
}
function weigerBijstandsaanvraag(doc, dossierObj, session){
  if (!eenhedenMetLeidingVan(session).includes("ae") && !isAdmin(session)) return;
  const live = vindLeefDoc(dossierObj.id, doc.id);
  if (!live){ alert("Deze aanvraag bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); render(); return; }
  live.doc.aeStatus = "afgewezen";
  live.doc.aeBeslissingDoor = session.naam;
  live.doc.aeBeslissingOp = nuAlsDatum();
  logActiviteit(session, "Bijstandsaanvraag afgewezen", live.dossierObj.naam);
  DB.save(db);
  render();
}
// Het "Ontvangen bijstandsaanvragen"-blokje op een AE-dossier: enkel verwijzingen, dus telkens
// live opzoeken; een intussen verwijderd LRD-dossier/document wordt gewoon overgeslagen.
function ontvangenBijstandHtml(d){
  const items = (d.ontvangenBijstandsaanvragen || []).map(ref => {
    const live = vindLeefDoc(ref.lrdDossierId, ref.lrdDocId);
    return live ? { doc: live.doc, dossierObj: live.dossierObj } : null;
  }).filter(Boolean);
  if (!items.length) return "";
  const rijen = items.map(({ doc, dossierObj }) => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;background:var(--panel2);border:1px solid var(--border2);border-radius:10px;margin-bottom:8px">
      <div>
        <div style="font-weight:700;font-size:13px">${escapeHtml(dossierObj.naam)}</div>
        <div class="muted" style="font-size:12px;margin-top:2px">${doc.reden ? (doc.reden.length > 140 ? doc.reden.slice(0, 140) + "&hellip;" : doc.reden) : ""}</div>
        <div class="muted" style="font-size:11px;margin-top:4px">Van de Recherche &middot; ${doc.auteur || ""} &middot; ${doc.datum || ""}</div>
      </div>
      <button class="btn btn-ghost btn-sm bekijk-bijstand-btn" data-dossier="${dossierObj.id}" data-doc="${doc.id}">Bekijk volledige aanvraag</button>
    </div>`).join("");
  return `
    <div class="card" style="margin-bottom:16px">
      <div class="section-title" style="margin-bottom:10px">Ontvangen bijstandsaanvragen van de Recherche</div>
      ${rijen}
    </div>`;
}
function wireOntvangenBijstandKnoppen(container, session){
  container.querySelectorAll(".bekijk-bijstand-btn").forEach(btn => btn.addEventListener("click", () => {
    const dObj = db.dossiers.find(x => x.id === btn.dataset.dossier);
    const docObj = dObj && (dObj.documenten || []).find(x => x.id === btn.dataset.doc);
    if (dObj && docObj) openDocDetail(docObj, dObj, session);
  }));
}

// Icoon per documenttype, enkel om de Discord-melding meteen visueel herkenbaar te maken.
const DISCORD_TYPE_EMOJI = {
  "Melding": "📣",
  "Algemeen verslag": "📄",
  "Bijkomende informatie": "ℹ️",
  "OBN-verslag": "👁️",
  "CSI-verslag": "🔬",
  "GO-verslag": "🚓",
  "Opdracht": "⚖️",
  "Verhoor-verslag": "🗣️",
  "Beschikbare resultaten": "📊",
  "TAP-dossier": "📞",
  "Bijstandsaanvraag": "🆘",
  "Briefing": "🗒️",
  "Actie-verslag": "📝"
};
// Escaped Discord-opmaaktekens (*, _, ~, `) in vrije tekst, zodat een titel of aanvulling die
// toevallig zo'n teken bevat de opmaak van de melding hieronder niet doorbreekt.
function discordEscape(str){
  return String(str || "").replace(/([*_~`])/g, "\\$1");
}
// Kort, modern Discord-berichtje met een koptekst (###), een vetgedrukte meta-regel en de
// inhoud als citaat (>), afgesloten met een kleine subtekst-regel (-#) als call-to-action &mdash;
// allemaal standaard Discord-markdown, dus dit rendert mooi zodra het in Discord geplakt wordt.
// Geeft bewust geen inhoud van het document/de aanvulling mee &mdash; enkel waar het over gaat
// (type/auteur/datum) en een link naar het portaal zelf, zodat mensen die echt moeten doorklikken
// om de details te zien in plaats van alles al in Discord te kunnen lezen.
function genereerDiscordMelding(doc, dossierObj){
  const laatsteAanvulling = (doc.aanvullingen || []).length ? doc.aanvullingen[doc.aanvullingen.length - 1] : null;
  // Een AE-Opdracht komt niet per se van justitie (zie openSimpleDocForm), dus daar gebruiken we
  // een neutraler icoon dan de weegschaal die bij een Recherche-Opdracht hoort.
  const emoji = (doc.type === "Opdracht" && dossierObj.eenheid === "ae") ? "🎯" : (DISCORD_TYPE_EMOJI[doc.type] || "📋");
  const auteur = discordEscape(doc.auteur);
  const datumTijd = doc.tijd ? `${doc.datum} om ${doc.tijd} uur` : doc.datum;
  const meta = `**${doc.type}**${auteur ? " · " + auteur : ""} · ${datumTijd}`;
  const kop = laatsteAanvulling ? `### 📝 ${discordEscape(dossierObj.naam)} — aanvulling` : `### ${emoji} ${discordEscape(dossierObj.naam)} — nieuw document`;
  const link = portaalLink(dossierObj, doc);
  return `${kop}\n${meta}\n[Bekijk in het portaal](${link})`;
}
function copyToClipboard(tekst, btn){
  const toon = (ok) => {
    if (!btn) return;
    const origineel = btn.textContent;
    btn.textContent = ok ? "Gekopieerd!" : "Kopiëren mislukt";
    setTimeout(() => { btn.textContent = origineel; }, 1500);
  };
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(tekst).then(() => toon(true)).catch(() => toon(false));
  } else {
    toon(false);
  }
}

function docTypeChipClass(type){
  if (type === "Observatieverslag" || type === "Verhoor-verslag" || VERSLAG_DOC_TYPES.includes(type) || (type && type.indexOf("Cobra") === 0)) return "chip-type";
  if (type === "Antwoord onderzoekshandeling") return "chip-open";
  if (type && type.indexOf("Resultaat") === 0) return "chip-open";
  if (type === "Beschikbare resultaten") return "chip-open";
  if (type === "Opdracht") return "chip-gold";
  if (type === "Briefing" || type === "Actie-verslag") return "chip-type";
  if (type === "Melding") return "chip-status-open";
  if (type === "Algemeen verslag") return "chip-muted-light";
  if (type === "Bijkomende informatie") return "chip-muted-light";
  if (type === "TAP-dossier") return "chip-alert";
  if (type === "Bijstandsaanvraag") return "chip-gold";
  return "chip-muted";
}

function docRow(doc, dossierObj, session){
  const ongelezen = isDocOngelezen(doc, session);
  const toonVerstuurBtn = doc.type === "Bijstandsaanvraag" && !doc.verstuurdNaarAE && magDocBewerken(doc, session, dossierObj.eenheid);
  const row = el(`<div class="card card-klik ${ongelezen ? "doc-unread" : ""}" style="display:flex;gap:16px;align-items:flex-start;${doc.pending ? "border-style:dashed;opacity:.75" : ""};margin-bottom:8px;cursor:pointer">
    <div style="flex:0 0 92px">
      <div style="font-size:12px;font-weight:600">${doc.datum}</div>
      <div class="muted" style="font-size:11px">${doc.tijd || ""}</div>
    </div>
    <div style="flex:1">
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:4px">
        ${ongelezen ? `<span class="doc-unread-dot" title="Nog niet geopend"></span>` : ""}
        <span class="chip ${docTypeChipClass(doc.type)}">${doc.type === "Opdracht" && doc.afkomstigVan ? (doc.type + " &ndash; " + doc.afkomstigVan) : doc.type}</span>
        ${doc.pending ? `<span class="chip chip-pending">In afwachting</span>` : ""}
        ${ongelezen ? `<span class="chip chip-gold">Nieuw</span>` : ""}
        ${doc.type === "Bijstandsaanvraag" ? aeStatusChipHtml(doc) : ""}
      </div>
      <div style="font-size:13px;font-weight:600">${docTitelKort(doc)}</div>
      <div class="muted" style="font-size:11px;margin-top:3px">${doc.auteur || ""}</div>
    </div>
    ${toonVerstuurBtn ? `<button class="btn btn-gold btn-sm" id="verstuurAeBtnTile" title="Stuurt deze aanvraag door naar de AE-leiding, die ze kan accepteren of afwijzen" style="flex:0 0 auto">Versturen naar AE</button>` : ""}
  </div>`);
  row.addEventListener("click", (e) => { if (!e.target.closest("#verstuurAeBtnTile")) openDocDetail(doc, dossierObj, session); });
  const verstuurBtn = row.querySelector("#verstuurAeBtnTile");
  if (verstuurBtn) verstuurBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    confirmModal("Deze bijstandsaanvraag doorsturen naar AE? De AE-leiding kan ze nadien accepteren of afwijzen.", () => {
      verstuurBijstandsaanvraagNaarAE(doc, dossierObj, session);
    }, "Versturen", "positief");
  });
  return row;
}

function dossierTijdlijn(d, session, showAddButton){
  if (showAddButton === undefined) showAddButton = true;
  const wrap = el(`<div></div>`);
  if (session && showAddButton){
    const addBtn = el(`<button class="btn btn-gold btn-sm" style="margin-bottom:16px">+ Document toevoegen</button>`);
    addBtn.addEventListener("click", () => openDocTypePicker(d, session));
    wrap.appendChild(addBtn);
  }
  // Op het scherm tonen we nieuwste eerst (handig om snel de laatste stand van zaken te zien
  // in een actief dossier); de PDF-export (genereerDossierExportHtml/genereerDocumentExportHtml)
  // blijft wel chronologisch oud-naar-nieuw, zoals een PV als verhaal hoort te lezen.
  const chronologisch = sortChronologisch(d.documenten, x => x.datum, x => x.tijd).reverse();
  chronologisch.forEach(doc => wrap.appendChild(docRow(doc, d, session)));
  if (!d.documenten.length) wrap.appendChild(el(`<div class="muted" style="font-size:13px">Nog geen documenten in dit dossier.</div>`));
  return wrap;
}
// Placeholder-icoon in .persoonthumb (zie style.css) voor een betrokkene zonder foto — SVG i.p.v.
// het vorige emoji-poppetje, zelfde lijnstijl als de rest van de app.
const PERSOON_THUMB_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="22" height="22" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
// Ronde profielfoto-avatar (ledenlijst-rij, profielkop) &mdash; zelfde placeholder-icoon als een
// betrokkene zonder foto als er geen profielfoto ingesteld is. Plaatshouder-HTML eerst, de echte
// beeldgegevens worden pas na het invoegen in de pagina opgehaald (zie wireAvatars), net als bij
// fotosGalerijHtml/wireFotosGalerij.
function avatarHtml(m, maat){
  maat = maat || 32;
  const stijl = `width:${maat}px;height:${maat}px;border-radius:50%;overflow:hidden;background:#20242e;display:flex;align-items:center;justify-content:center;flex:0 0 auto;color:#565c70`;
  return m && m.profielFoto
    ? `<div class="profiel-avatar" data-foto-id="${m.profielFoto}" style="${stijl};background-size:cover;background-position:center"></div>`
    : `<div class="profiel-avatar" style="${stijl}">${PERSOON_THUMB_SVG}</div>`;
}
function wireAvatars(container){
  container.querySelectorAll(".profiel-avatar[data-foto-id]").forEach(div => {
    laadFoto(div.dataset.fotoId, (dataUrl) => { div.style.backgroundImage = `url(${dataUrl})`; }, () => {
      // Foto niet (meer) gevonden: val terug op hetzelfde placeholder-icoon als een lid zonder
      // profielfoto, i.p.v. een stille, blijvend lege/zwarte cirkel te tonen.
      div.innerHTML = PERSOON_THUMB_SVG;
    });
  });
}
// Zoekt het huidige lid op aan de hand van een auteursnaam (zoals overal bij auteur/aanvulling:
// een momentopname op naam, geen ID &mdash; zie computeMemberStats hierboven), zodat een
// "Opgesteld door"-veld ook meteen de huidige profielfoto van dat lid kan tonen. Geeft null als er
// geen (meer) een lid met die naam bestaat (bv. naam gewijzigd of lid verwijderd); avatarHtml valt
// in dat geval vanzelf terug op het neutrale plaatshoudericoon.
function vindLidOpNaam(naam){
  return db.members.find(m => m.naam === naam) || null;
}
// Kleine avatar + naam, voor een "Opgesteld door"-veld in de interactieve documentweergave
// (openDocDetail) &mdash; bewust NIET gebruikt in de export/afdrukweergave (docExportHtml): een
// officieel verslag blijft daar sober tekst, zonder avatars.
function auteurValHtml(naam){
  return `<span style="display:inline-flex;align-items:center;gap:6px;min-width:0">${avatarHtml(vindLidOpNaam(naam), 20)}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(naam || "")}</span></span>`;
}
// Enkelvoudige, bewerkbare foto-widget voor het persoonlijk profiel (anders dan maakFotoWidget
// hierboven, dat een hele reeks foto's beheert): toont de huidige profielfoto (klik om te
// verwijderen) of een "+"-knop om er één te kiezen/uploaden. "state.profielFoto" wordt in place
// aangepast, net als idsRef bij maakFotoWidget.
// Laat de gebruiker een net gekozen foto verslepen/in- en uitzoomen binnen een rond kadertje,
// zodat die zelf bepaalt welk deel van de foto als profielfoto gebruikt wordt (i.p.v. gewoon het
// midden van de originele foto). Hangt als eigen laag bovenop een eventueel al openstaand
// formulier (zelfde patroon als openInfoPopup), zodat dat formulier niet verloren gaat. Roept bij
// "Gebruiken" onBevestigen(dataUrl) aan met het bijgesneden resultaat (een vierkante, al
// gecomprimeerde JPEG-dataURL, klaar om via uploadFotoDataUrl opgeslagen te worden); bij
// "Annuleren"/het kruisje gebeurt er niets. "bronUrl" moet een object-URL zijn (zie
// URL.createObjectURL) &mdash; die wordt hier zelf terug vrijgegeven zodra dit kadertje sluit.
function openFotoCropper(bronUrl, onBevestigen){
  const VIEWPORT = 260, OUTPUT = 480, MAX_ZOOM = 4;
  const overlay = el(`<div class="modal-backdrop" style="z-index:250">
    <div class="modal" style="max-width:360px">
      <div class="modal-head"><h2>Foto plaatsen</h2><button class="modal-close" id="cropSluit">&times;</button></div>
      <div class="hint" style="margin-bottom:12px">Sleep om te verschuiven; gebruik de schuifbalk of scroll om in-/uit te zoomen.</div>
      <div style="display:flex;justify-content:center;margin-bottom:16px">
        <div id="cropViewport" style="width:${VIEWPORT}px;height:${VIEWPORT}px;border-radius:50%;overflow:hidden;position:relative;background:#000;cursor:grab;touch-action:none;border:2px solid var(--border2)">
          <img id="cropImg" src="${bronUrl}" style="position:absolute;left:0;top:0;transform-origin:0 0;user-select:none;pointer-events:none" draggable="false">
        </div>
      </div>
      <input type="range" id="cropZoom" min="0" max="100" value="0" style="width:100%;margin-bottom:16px">
      <div style="display:flex;gap:10px">
        <button class="btn btn-ghost" id="cropAnnuleer" style="flex:1;justify-content:center">Annuleren</button>
        <button class="btn btn-gold" id="cropBevestig" style="flex:1;justify-content:center">Gebruiken</button>
      </div>
    </div>
  </div>`);
  document.body.appendChild(overlay);
  const viewport = overlay.querySelector("#cropViewport");
  const img = overlay.querySelector("#cropImg");
  const zoomSlider = overlay.querySelector("#cropZoom");
  function sluiten(){ URL.revokeObjectURL(bronUrl); overlay.remove(); }
  overlay.querySelector("#cropSluit").addEventListener("click", sluiten);
  overlay.querySelector("#cropAnnuleer").addEventListener("click", sluiten);

  let baseScale = 1, zoom = 1, offsetX = 0, offsetY = 0, natW = 0, natH = 0;
  // Zorgt dat de afbeelding altijd het volledige rondje blijft bedekken (geen lege randen), door
  // de verschuiving te begrenzen tot wat op de huidige zoomgraad nog mogelijk is.
  function klem(){
    const w = natW * baseScale * zoom, h = natH * baseScale * zoom;
    const minX = Math.min(0, VIEWPORT - w), minY = Math.min(0, VIEWPORT - h);
    offsetX = Math.max(minX, Math.min(0, offsetX));
    offsetY = Math.max(minY, Math.min(0, offsetY));
  }
  function toepassen(){
    klem();
    const schaal = baseScale * zoom;
    img.style.width = (natW * schaal) + "px";
    img.style.height = (natH * schaal) + "px";
    img.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
  }
  // Zoomt in/uit met het gegeven ankerpunt (standaard het midden van het rondje) dat op zijn plek
  // blijft staan &mdash; zelfde idee als zoomAt() bij de dossierkaart, maar dan voor dit kadertje.
  function zetZoom(nieuweZoom, ankerX, ankerY){
    if (ankerX === undefined){ ankerX = VIEWPORT / 2; ankerY = VIEWPORT / 2; }
    const oudeSchaal = baseScale * zoom;
    const imgX = (ankerX - offsetX) / oudeSchaal, imgY = (ankerY - offsetY) / oudeSchaal;
    zoom = Math.max(1, Math.min(MAX_ZOOM, nieuweZoom));
    const nieuweSchaal = baseScale * zoom;
    offsetX = ankerX - imgX * nieuweSchaal;
    offsetY = ankerY - imgY * nieuweSchaal;
    zoomSlider.value = String(Math.round(((zoom - 1) / (MAX_ZOOM - 1)) * 100));
    toepassen();
  }
  img.addEventListener("load", () => {
    natW = img.naturalWidth; natH = img.naturalHeight;
    baseScale = Math.max(VIEWPORT / natW, VIEWPORT / natH);
    zoom = 1;
    offsetX = (VIEWPORT - natW * baseScale) / 2;
    offsetY = (VIEWPORT - natH * baseScale) / 2;
    toepassen();
  });
  zoomSlider.addEventListener("input", () => {
    const t = Number(zoomSlider.value) / 100;
    zetZoom(1 + t * (MAX_ZOOM - 1));
  });
  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zetZoom(zoom * factor, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  let slepen = false, startX = 0, startY = 0, startOffX = 0, startOffY = 0;
  viewport.addEventListener("pointerdown", (e) => {
    slepen = true;
    startX = e.clientX; startY = e.clientY; startOffX = offsetX; startOffY = offsetY;
    viewport.style.cursor = "grabbing";
    viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener("pointermove", (e) => {
    if (!slepen) return;
    offsetX = startOffX + (e.clientX - startX);
    offsetY = startOffY + (e.clientY - startY);
    toepassen();
  });
  function stopSlepen(){ slepen = false; viewport.style.cursor = "grab"; }
  viewport.addEventListener("pointerup", stopSlepen);
  viewport.addEventListener("pointercancel", stopSlepen);

  overlay.querySelector("#cropBevestig").addEventListener("click", () => {
    const schaal = baseScale * zoom;
    const srcX = Math.max(0, -offsetX / schaal), srcY = Math.max(0, -offsetY / schaal);
    const srcW = Math.min(VIEWPORT / schaal, natW - srcX), srcH = Math.min(VIEWPORT / schaal, natH - srcY);
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT; canvas.height = OUTPUT;
    canvas.getContext("2d").drawImage(img, srcX, srcY, srcW, srcH, 0, 0, OUTPUT, OUTPUT);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    sluiten();
    onBevestigen(dataUrl);
  });
}
function maakProfielFotoWidget(container, state, session){
  function tekenen(){
    container.innerHTML = "";
    const thumb = document.createElement("div");
    thumb.className = "photothumb";
    thumb.style.cssText = "border-radius:50%;background-size:cover;background-position:center";
    if (state.profielFoto){
      thumb.title = "Klik om te verwijderen";
      laadFoto(state.profielFoto, (dataUrl) => { thumb.style.backgroundImage = `url(${dataUrl})`; });
      thumb.addEventListener("click", () => { pendingVerwijderdeFotoIds.push(state.profielFoto); state.profielFoto = null; tekenen(); });
    } else {
      thumb.textContent = "+";
      thumb.title = "Foto toevoegen";
      thumb.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "file"; input.accept = "image/*";
        input.addEventListener("change", () => {
          const file = input.files[0];
          if (!file) return;
          if (!file.type || !file.type.startsWith("image/")){ alert("Kies een afbeeldingsbestand."); return; }
          // Eerst laten verslepen/in-uitzoomen binnen een rond kadertje (openFotoCropper), zodat het
          // lid zelf bepaalt welk deel van de foto als profielfoto gebruikt wordt; pas het resultaat
          // daarvan wordt effectief geüpload (dus niet de volledige, ongesneden foto).
          const objectUrl = URL.createObjectURL(file);
          openFotoCropper(objectUrl, (dataUrl) => {
            thumb.textContent = "…";
            uploadFotoDataUrl(dataUrl, session).then(id => { state.profielFoto = id; tekenen(); }).catch(err => {
              console.error("Foto uploaden mislukt:", err);
              alert("Foto uploaden mislukt. Controleer je internetverbinding en probeer opnieuw.");
              thumb.textContent = "+";
            });
          });
        });
        input.click();
      });
    }
    container.appendChild(thumb);
  }
  tekenen();
}
function dossierBetrokkenen(d, session){
  // Bewerken/verwijderen van een bestaande betrokkene is beperkt tot admin en leiding van de eigen
  // eenheid, maar elk ingelogd lid mag een nieuwe betrokkene toevoegen (bv. na een vaststelling of
  // tussenkomst).
  const canEdit = magDossierBewerken(d, session);
  const dossierId = d.id;
  const wrap = el(`<div></div>`);
  const addBtn = el(`<button class="btn btn-gold btn-sm" style="margin-bottom:16px">+ Betrokkene toevoegen</button>`);
  addBtn.addEventListener("click", () => openBetrokkeneForm(d, null));
  wrap.appendChild(addBtn);
  if (!d.betrokkenen.length) wrap.appendChild(el(`<div class="muted" style="font-size:13px">Geen betrokkenen geregistreerd.</div>`));
  sortBetrokkenen(d.betrokkenen).forEach(b => {
    const row = el(`<div class="card" style="display:flex;gap:14px;align-items:flex-start;margin-bottom:8px">
      <div class="persoonthumb">${PERSOON_THUMB_SVG}</div>
      <div style="flex:1">
        <div class="row" style="margin-bottom:0">
          <div><div style="font-weight:600;font-size:13px">${escapeHtml(b.naam)}</div><div class="muted" style="font-size:11px">${b.detail}</div></div>
          <div style="display:flex;align-items:center;gap:10px">
            <span class="chip ${b.tagClass}">${b.tag}</span>
            ${canEdit ? `<button class="btn btn-ghost btn-sm edit-b">Bewerken</button><button class="btn btn-danger btn-sm del-b">Verwijderen</button>` : ""}
          </div>
        </div>
        ${b.signalement ? `<div class="muted verslag-tekst" style="font-size:12px;margin-top:8px">${renderSectieTekst(b.signalement)}</div>` : ""}
        ${fotosGalerijHtml(b.fotos)}
      </div>
    </div>`);
    wireFotosGalerij(row);
    if (canEdit){
      row.querySelector(".edit-b").addEventListener("click", () => {
        const live = vindLeefBetrokkene(dossierId, b.id);
        if (!live){ render(); return; }
        openBetrokkeneForm(live.dossierObj, live.betrokkene);
      });
      row.querySelector(".del-b").addEventListener("click", () => {
        confirmModal("Deze betrokkene verwijderen?", () => {
          const live = vindLeefBetrokkene(dossierId, b.id);
          if (!live){ render(); return; }
          (live.betrokkene.fotos || []).forEach(verwijderFoto);
          live.dossierObj.betrokkenen = live.dossierObj.betrokkenen.filter(x => x.id !== b.id);
          DB.save(db); render();
        });
      });
    }
    wrap.appendChild(row);
  });
  return wrap;
}

function openBetrokkeneForm(d, betrokkene){
  pendingVerwijderdeFotoIds = [];
  // Zie openSimpleDocForm hierboven: enkel ID's bewaren, bij opslaan altijd live opzoeken.
  const dossierId = d.id;
  const betrokkeneId = betrokkene ? betrokkene.id : null;
  const isNew = !betrokkene;
  const b = betrokkene || { naam: "", detail: "", tag: "Verdachte", tagClass: "chip-wanted", signalement: "", fotos: [] };
  const state = { fotos: (b.fotos || []).slice() };
  const tagOptions = [
    { tag: "Verdachte", cls: "chip-wanted" },
    { tag: "Slachtoffer", cls: "chip-open" },
    { tag: "Bron/Getuige", cls: "chip-open" },
    { tag: "Melder", cls: "chip-open" },
    { tag: "Andere", cls: "chip-muted" }
  ];
  openModal(`
    <div class="modal-head"><h2>${isNew ? "Betrokkene toevoegen" : "Betrokkene bewerken"}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Naam</label><input id="fNaam" value="${escapeHtml(b.naam)}"></div>
    <div class="field"><label>Detail</label><input id="fDetail" value="${b.detail}"></div>
    <div class="field"><label>Tag</label>
      <select id="fTag">${tagOptions.map(o => `<option value="${o.tag}|${o.cls}" ${b.tag === o.tag ? "selected" : ""}>${o.tag}</option>`).join("")}</select>
    </div>
    <div class="field"><label>Signalement / extra informatie</label>
      <div class="quill-fSignalement"></div>
      <textarea id="fSignalement" rows="3" style="resize:vertical">${b.signalement || ""}</textarea>
    </div>
    <div class="field"><label>Foto's (optioneel)</label>
      <div id="bFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
    </div>
    <div style="display:flex;gap:10px;margin-top:10px">
      <button class="btn btn-gold" id="saveB">Opslaan</button>
      ${!isNew ? `<button class="btn btn-danger" id="delB">Verwijderen</button>` : ""}
    </div>
  `);
  maakFotoWidget(document.getElementById("bFotosWrap"), state.fotos, getSession());
  document.getElementById("mClose").addEventListener("click", closeModal);
  wireVeldQuillEditor(document.getElementById("modal-root"), ".quill-fSignalement", "#fSignalement");
  document.getElementById("saveB").addEventListener("click", () => {
    const naam = document.getElementById("fNaam").value.trim();
    const detail = document.getElementById("fDetail").value.trim();
    const [tag, tagClass] = document.getElementById("fTag").value.split("|");
    const signalement = sectieTekstTrim(document.getElementById("fSignalement").value);
    const fotos = state.fotos;
    if (!naam){ alert("Vul een naam in."); return; }
    if (isNew){
      const liveDossierObj = vindLeefDossier(dossierId);
      if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      liveDossierObj.betrokkenen.push({ id: genereerBetrokkeneId(), naam, detail, tag, tagClass, signalement, fotos });
      logActiviteit(getSession(), `Betrokkene toegevoegd: "${naam}"`, liveDossierObj.naam);
    } else {
      const live = vindLeefBetrokkene(dossierId, betrokkeneId);
      if (!live){ alert("Deze betrokkene bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      const liveB = live.betrokkene;
      liveB.naam = naam; liveB.detail = detail; liveB.tag = tag; liveB.tagClass = tagClass; liveB.signalement = signalement; liveB.fotos = fotos;
    }
    flushPendingVerwijderdeFotoIds();
    DB.save(db); closeModal(); render();
  });
  if (!isNew){
    document.getElementById("delB").addEventListener("click", () => {
      const live = vindLeefBetrokkene(dossierId, betrokkeneId);
      if (!live){ closeModal(); render(); return; }
      (live.betrokkene.fotos || []).forEach(verwijderFoto);
      live.dossierObj.betrokkenen = live.dossierObj.betrokkenen.filter(x => x.id !== betrokkeneId);
      logActiviteit(getSession(), `Betrokkene verwijderd: "${live.betrokkene.naam}"`, live.dossierObj.naam);
      DB.save(db); closeModal(); render();
    });
  }
}

/* ---------------- voertuigen ---------------- */
// Zelfde opbouw als dossierBetrokkenen: elk ingelogd lid mag toevoegen, admin en leiding van de
// eigen eenheid mogen bewerken/verwijderen. Een voertuig kan gelinkt worden aan een betrokkene (op
// naam, net zoals een document zijn auteur op naam bijhoudt &mdash; er bestaat geen apart
// id-systeem voor betrokkenen).
// Placeholder-icoon in .persoonthumb (zie style.css) voor een voertuig zonder foto — zelfde opzet
// als PERSOON_THUMB_SVG hierboven.
const VOERTUIG_THUMB_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="22" height="22" aria-hidden="true"><path d="M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11"/><rect x="3" y="11" width="18" height="6" rx="2"/><circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/></svg>`;
function dossierVoertuigen(d, session){
  const canEdit = magDossierBewerken(d, session);
  const dossierId = d.id;
  const wrap = el(`<div></div>`);
  const addBtn = el(`<button class="btn btn-gold btn-sm" style="margin-bottom:16px">+ Voertuig toevoegen</button>`);
  addBtn.addEventListener("click", () => openVoertuigForm(d, null));
  wrap.appendChild(addBtn);
  if (!d.voertuigen.length) wrap.appendChild(el(`<div class="muted" style="font-size:13px">Geen voertuigen geregistreerd.</div>`));
  d.voertuigen.forEach(v => {
    const row = el(`<div class="card" style="display:flex;gap:14px;align-items:flex-start;margin-bottom:8px">
      <div class="persoonthumb">${VOERTUIG_THUMB_SVG}</div>
      <div style="flex:1">
        <div class="row" style="margin-bottom:0">
          <div><div style="font-weight:600;font-size:13px" class="mono">${v.kenteken || "&mdash;"}</div><div class="muted" style="font-size:11px">${v.merkModel}${v.kleur ? " &middot; " + v.kleur : ""}</div></div>
          <div style="display:flex;align-items:center;gap:10px">
            ${v.betrokkeneNaam ? `<span class="chip chip-muted-light">${v.betrokkeneNaam}</span>` : ""}
            ${canEdit ? `<button class="btn btn-ghost btn-sm edit-v">Bewerken</button><button class="btn btn-danger btn-sm del-v">Verwijderen</button>` : ""}
          </div>
        </div>
        ${v.notities ? `<div class="muted verslag-tekst" style="font-size:12px;margin-top:8px">${renderSectieTekst(v.notities)}</div>` : ""}
        ${fotosGalerijHtml(v.fotos)}
      </div>
    </div>`);
    wireFotosGalerij(row);
    if (canEdit){
      row.querySelector(".edit-v").addEventListener("click", () => {
        const live = vindLeefVoertuig(dossierId, v.id);
        if (!live){ render(); return; }
        openVoertuigForm(live.dossierObj, live.voertuig);
      });
      row.querySelector(".del-v").addEventListener("click", () => {
        confirmModal("Dit voertuig verwijderen?", () => {
          const live = vindLeefVoertuig(dossierId, v.id);
          if (!live){ render(); return; }
          (live.voertuig.fotos || []).forEach(verwijderFoto);
          live.dossierObj.voertuigen = live.dossierObj.voertuigen.filter(x => x.id !== v.id);
          DB.save(db); render();
        });
      });
    }
    wrap.appendChild(row);
  });
  return wrap;
}

function openVoertuigForm(d, voertuig){
  pendingVerwijderdeFotoIds = [];
  // Zie openSimpleDocForm hierboven: enkel ID's bewaren, bij opslaan altijd live opzoeken.
  const dossierId = d.id;
  const voertuigId = voertuig ? voertuig.id : null;
  const isNew = !voertuig;
  const v = voertuig || { kenteken: "", merkModel: "", kleur: "", betrokkeneNaam: "", notities: "", fotos: [] };
  const state = { fotos: (v.fotos || []).slice() };
  const betrokkeneOpties = d.betrokkenen.map(b => b.naam);
  openModal(`
    <div class="modal-head"><h2>${isNew ? "Voertuig toevoegen" : "Voertuig bewerken"}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="field"><label>Kenteken</label><input id="fKenteken" class="mono" value="${v.kenteken}"></div>
    <div class="row2">
      <div class="field"><label>Merk / model</label><input id="fMerkModel" value="${v.merkModel}"></div>
      <div class="field"><label>Kleur</label><input id="fKleur" value="${v.kleur}"></div>
    </div>
    <div class="field"><label>Betrokkene (optioneel)</label>
      <select id="fBetrokkene">
        <option value="">&mdash; geen &mdash;</option>
        ${betrokkeneOpties.map(n => `<option value="${n}" ${v.betrokkeneNaam === n ? "selected" : ""}>${n}</option>`).join("")}
      </select>
    </div>
    <div class="field"><label>Notities (optioneel)</label>
      <div class="quill-fNotities"></div>
      <textarea id="fNotities" rows="3" style="resize:vertical">${v.notities || ""}</textarea>
    </div>
    <div class="field"><label>Foto's (optioneel)</label>
      <div id="vFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
    </div>
    <div style="display:flex;gap:10px;margin-top:10px">
      <button class="btn btn-gold" id="saveV">Opslaan</button>
      ${!isNew ? `<button class="btn btn-danger" id="delV">Verwijderen</button>` : ""}
    </div>
  `);
  maakFotoWidget(document.getElementById("vFotosWrap"), state.fotos, getSession());
  document.getElementById("mClose").addEventListener("click", closeModal);
  wireVeldQuillEditor(document.getElementById("modal-root"), ".quill-fNotities", "#fNotities");
  document.getElementById("saveV").addEventListener("click", () => {
    const kenteken = document.getElementById("fKenteken").value.trim();
    const merkModel = document.getElementById("fMerkModel").value.trim();
    const kleur = document.getElementById("fKleur").value.trim();
    const betrokkeneNaam = document.getElementById("fBetrokkene").value;
    const notities = sectieTekstTrim(document.getElementById("fNotities").value);
    const fotos = state.fotos;
    if (!kenteken && !merkModel) return;
    if (isNew){
      const liveDossierObj = vindLeefDossier(dossierId);
      if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      liveDossierObj.voertuigen.push({ id: genereerVoertuigId(), kenteken, merkModel, kleur, betrokkeneNaam, notities, fotos });
      logActiviteit(getSession(), `Voertuig toegevoegd: "${kenteken || merkModel}"`, liveDossierObj.naam);
    } else {
      const live = vindLeefVoertuig(dossierId, voertuigId);
      if (!live){ alert("Dit voertuig bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      const liveV = live.voertuig;
      liveV.kenteken = kenteken; liveV.merkModel = merkModel; liveV.kleur = kleur; liveV.betrokkeneNaam = betrokkeneNaam; liveV.notities = notities; liveV.fotos = fotos;
    }
    flushPendingVerwijderdeFotoIds();
    DB.save(db); closeModal(); render();
  });
  if (!isNew){
    document.getElementById("delV").addEventListener("click", () => {
      const live = vindLeefVoertuig(dossierId, voertuigId);
      if (!live){ closeModal(); render(); return; }
      (live.voertuig.fotos || []).forEach(verwijderFoto);
      live.dossierObj.voertuigen = live.dossierObj.voertuigen.filter(x => x.id !== voertuigId);
      logActiviteit(getSession(), `Voertuig verwijderd: "${live.voertuig.kenteken || live.voertuig.merkModel}"`, live.dossierObj.naam);
      DB.save(db); closeModal(); render();
    });
  }
}

/* ---------------- document detail ---------------- */
// Briefhoofd bovenaan elk verslag: eigen BelgiëPD-logo + titel, en voor een Opdracht een eigen
// (niet-officieel, zelf getekend) weegschaal-icoon dat het parket/de onderzoeksrechter symboliseert
// &mdash; bewust geen echt logo van politie of Openbaar Ministerie.
function justitieBadgeSvg(){
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#8a6a2c" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 3v17M5 7l-3 5.5a3 3 0 0 0 6 0L5 7Zm14 0l-3 5.5a3 3 0 0 0 6 0L19 7ZM4.2 7h7.6M12.2 7h7.6M8 21h8"/>
  </svg>`;
}
function pvHeadHtml(doc, dossierObj, extraBadgeHtml){
  // Weergavenummer: de chronologische positie van dit document BINNEN dit dossier (oudste eerst,
  // zelfde volgorde als dossierTijdlijn/de dossier-export hieronder) &mdash; niet het interne
  // doc.id. Dat laatste (bv. "d16") komt van db.nextDocId, een globale teller over ALLE dossiers
  // heen, en springt dus zomaar naar hoge nummers ook in een dossier met maar één document. Dat
  // interne ID blijft wel gewoon bestaan en ongewijzigd (links, opzoekingen, enz. blijven erop
  // steunen) &mdash; enkel dit weergavenummer in de koptekst verandert.
  const chronologisch = dossierObj ? sortChronologisch(dossierObj.documenten || [], x => x.datum, x => x.tijd) : [];
  const volgnummer = doc.id ? chronologisch.findIndex(x => x.id === doc.id) + 1 : 0;
  const ref = ((dossierObj && dossierObj.naam) || "").toUpperCase() + (volgnummer ? " &middot; D" + volgnummer : "");
  const isAeDoc = (dossierObj && dossierObj.eenheid) === "ae";
  // Het weegschaal-badge staat voor een officiële justitie-opdracht (PDK/onderzoeksrechter) en
  // geldt daarom enkel bij een Recherche-Opdracht; een AE-Opdracht kan van eender wie komen (zie
  // openSimpleDocForm) en krijgt dit badge niet.
  const isOpdracht = doc.type === "Opdracht" && !isAeDoc;
  const eenheidLabel = isAeDoc ? "AE" : "Recherche";
  const logoBestand = isAeDoc ? "assets/ae_logo.png" : "assets/logo.png";
  return `
    <div class="pv-head">
      <div class="pv-head-row">
        <img src="${new URL(logoBestand, location.href).href}" alt="" class="pv-logo">
        <div style="flex:1">
          <div class="pv-eyebrow">${eenheidLabel} &middot; BelgiëPD</div>
          <h3>${doc.type.toUpperCase()}${extraBadgeHtml || ""}</h3>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px">
          <div class="pv-ref">${ref}</div>
          ${isOpdracht ? `<div class="pv-justitie-badge" title="Officiële opdracht &mdash; ${doc.afkomstigVan || ""}">${justitieBadgeSvg()}</div>` : ""}
        </div>
      </div>
    </div>`;
}
function openDocDetail(doc, dossierObj, session){
  // Deze detailweergave kan een tijdje openstaan (bv. terwijl iemand het rustig doorleest); bij
  // verwijderen daarom altijd live opnieuw opzoeken op ID, niet filteren op de (mogelijk intussen
  // stale) objectreferentie zelf &mdash; zelfde reden als bij de aanvullingen-fix hierboven. Ook
  // meteen hier al, zodat zelfs het openen zelf (en de "gelezen"-markering) op de actuele versie werkt.
  const dossierId = dossierObj.id;
  const docId = doc.id;
  const live = vindLeefDoc(dossierId, docId);
  if (live){ doc = live.doc; dossierObj = live.dossierObj; }
  const canEdit = magDocBewerken(doc, session, dossierObj.eenheid);
  markDocAlsGelezen(doc, session);
  if (doc.tijdstippen){
    const rowsLabel = tussenkomstRowsInfo(doc.type).label;
    const tijHtml = doc.tijdstippen.map(t => `
      <div style="display:flex;gap:10px;align-items:baseline;margin-bottom:6px">
        <span class="mono" style="font-size:12px;color:var(--gold);min-width:46px">${t.tijd || "&ndash;"}</span>
        <span style="font-size:13px">${t.label || ""}</span>
      </div>`).join("");
    const rowsHtml = (doc.rows || []).length ? `
      <div class="pv-loc">
        <div class="lbl">${rowsLabel}</div>
        <table class="simple" style="margin-top:8px">
          <tbody>${doc.rows.map(r => `<tr><td style="font-weight:600;width:40%">${r.label}</td><td>${r.waarde}</td></tr>`).join("")}</tbody>
        </table>
      </div>` : "";
    const fotosHtml = fotosGalerijHtml(doc.foto_s, "margin-top:14px");
    const aanvullingenHtml = aanvullingenSectieHtml(doc, session, dossierObj.eenheid);
    openModal(`
      <div class="modal-head"><h2>${doc.type}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="pv-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${auteurValHtml(doc.auteur)}</div></div>
          <div><div class="lbl">Datum</div><div class="val">${doc.datum}</div></div>
          <div><div class="lbl">Postcode</div><div class="val">${doc.postcode || "&mdash;"}</div></div>
        </div>
        <div class="pv-body">
          <div class="pv-loc">
            <div class="lbl">Tijdstippen</div>
            <div style="margin-top:8px">${tijHtml || `<span class="muted" style="font-size:12px">Geen tijdstippen genoteerd.</span>`}</div>
          </div>
          ${doc.bevindingen ? `<div class="pv-loc"><div class="lbl">Bevindingen</div><div class="verslag-tekst" style="margin-top:8px">${renderSectieTekst(doc.bevindingen)}</div></div>` : ""}
          ${rowsHtml}
          ${fotosHtml}
          ${aanvullingenHtml}
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
        ${addAanvullingBtnHtml(doc, session, dossierObj.eenheid)}
        ${canEdit ? `<button class="btn btn-ghost btn-sm" id="copyDiscordBtn">Kopieer Discord-melding</button><button class="btn btn-gold btn-sm" id="editDocBtn">Bewerken</button><button class="btn btn-danger btn-sm" id="delDocBtn">Verwijderen</button>` : ""}
      </div>
    `, true, { geenWijzigingen: true });
    wireFotosGalerij(document.getElementById("modal-root"));
    wireAvatars(document.getElementById("modal-root"));
    document.getElementById("mClose").addEventListener("click", closeModal);
    wireAanvullingenKnoppen(doc, dossierObj, session);
    if (canEdit){
      document.getElementById("copyDiscordBtn").addEventListener("click", (e) => copyToClipboard(genereerDiscordMelding(doc, dossierObj), e.target));
      document.getElementById("editDocBtn").addEventListener("click", () => { closeModal(); openTussenkomstForm(dossierObj, session, doc.type, doc); });
      document.getElementById("delDocBtn").addEventListener("click", () => {
        confirmModal("Dit document verwijderen? Het verdwijnt ook uit de tijdlijn.", () => {
          const live = vindLeefDoc(dossierId, docId);
          if (!live){ closeModal(); render(); return; }
          fotoIdsVanDoc(live.doc).forEach(verwijderFoto);
          live.dossierObj.documenten = live.dossierObj.documenten.filter(x => x.id !== docId);
          logActiviteit(session, `${live.doc.type} verwijderd`, live.dossierObj.naam);
          DB.save(db); render();
        });
      });
    }
    return;
  }
  if (doc.locaties){
    // De specialisatie-badge wordt enkel getoond als het type die niet al zelf vermeldt (bv. legacy "Observatieverslag").
    const showSpecBadge = doc.specialisatie && !doc.type.toUpperCase().startsWith(doc.specialisatie.toUpperCase());
    let locsHtml = sortChronologisch(doc.locaties, x => x.datum, x => x.tijd).map((l, i) => `
      <div class="pv-loc">
        <div class="lbl">Locatie ${i + 1} &middot; postcode ${l.postcode}</div>
        <div style="font-size:11px;color:#8a90a3;margin-bottom:10px">${l.datum} &middot; ${l.tijd}</div>
        <div class="verslag-tekst" style="margin-bottom:${(l.foto_s && l.foto_s.length) ? "12px" : "0"}">${renderSectieTekst(l.tekst)}</div>
        ${fotosGalerijHtml(l.foto_s, "")}
      </div>`).join("");
    const aanvullingenHtml = aanvullingenSectieHtml(doc, session, dossierObj.eenheid);
    openModal(`
      <div class="modal-head"><h2>${doc.type}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="pv-doc">
        ${pvHeadHtml(doc, dossierObj, showSpecBadge ? ` <span style="font-size:10px;font-weight:700;border:1px solid #b08a3e;color:#b08a3e;border-radius:999px;padding:2px 10px;margin-left:8px;vertical-align:middle">${doc.specialisatie}</span>` : "")}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${auteurValHtml(doc.auteur)}</div></div>
          <div><div class="lbl">Aantal locaties</div><div class="val">${doc.locaties.length}</div></div>
        </div>
        <div class="pv-body">${locsHtml}${aanvullingenHtml}</div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
        ${addAanvullingBtnHtml(doc, session, dossierObj.eenheid)}
        ${canEdit ? `<button class="btn btn-ghost btn-sm" id="copyDiscordBtn">Kopieer Discord-melding</button><button class="btn btn-gold btn-sm" id="editDocBtn">Bewerken</button><button class="btn btn-danger btn-sm" id="delDocBtn">Verwijderen</button>` : ""}
      </div>
    `, true, { geenWijzigingen: true });
    wireFotosGalerij(document.getElementById("modal-root"));
    wireAvatars(document.getElementById("modal-root"));
    document.getElementById("mClose").addEventListener("click", closeModal);
    wireAanvullingenKnoppen(doc, dossierObj, session);
    if (canEdit){
      document.getElementById("copyDiscordBtn").addEventListener("click", (e) => copyToClipboard(genereerDiscordMelding(doc, dossierObj), e.target));
      document.getElementById("editDocBtn").addEventListener("click", () => { closeModal(); openVerslagForm(dossierObj, session, doc.type, doc); });
      document.getElementById("delDocBtn").addEventListener("click", () => {
        confirmModal("Dit document verwijderen? Het verdwijnt ook uit de tijdlijn.", () => {
          const live = vindLeefDoc(dossierId, docId);
          if (!live){ closeModal(); render(); return; }
          fotoIdsVanDoc(live.doc).forEach(verwijderFoto);
          live.dossierObj.documenten = live.dossierObj.documenten.filter(x => x.id !== docId);
          logActiviteit(session, `${live.doc.type} verwijderd`, live.dossierObj.naam);
          DB.save(db); render();
        });
      });
    }
    return;
  }
  if (SIMPLE_DOC_TYPES.includes(doc.type)){
    const linkLine = doc.externLink ? `<div style="margin-top:16px"><a href="${doc.externLink}" target="_blank" rel="noopener">Externe link &rarr;</a></div>` : "";
    const secties = doc.secties && doc.secties.length ? doc.secties : (doc.inhoud ? [{ kop: "", tekst: doc.inhoud }] : []);
    const sectiesHtml = secties.map(s => {
      const lblDelen = [];
      if (s.kop) lblDelen.push(s.kop);
      if (s.postcode) lblDelen.push("postcode " + s.postcode);
      const lbl = lblDelen.join(" &middot; ");
      const fotosHtml = fotosGalerijHtml(s.fotos, "margin-top:10px");
      return `
      <div class="pv-loc">
        ${lbl ? `<div class="lbl">${lbl}</div>` : ""}
        <div class="verslag-tekst" style="${lbl ? "margin-top:8px" : ""}">${renderSectieTekst(s.tekst)}</div>
        ${fotosHtml}
      </div>`;
    }).join("");
    const aanvullingenHtml = aanvullingenSectieHtml(doc, session, dossierObj.eenheid);
    openModal(`
      <div class="modal-head"><h2>${doc.type}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="pv-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          ${doc.type === "Opdracht" && dossierObj.eenheid === "ae" ? `<div><div class="lbl">Afkomstig van</div><div class="val">${doc.afkomstigVan || ""}</div></div><div><div class="lbl">Geregistreerd door</div><div class="val">${auteurValHtml(doc.auteur)}</div></div>` : doc.type === "Opdracht" ? `<div><div class="lbl">Afkomstig van</div><div class="val">${doc.afkomstigVan || ""}</div></div>` : `<div><div class="lbl">Opgesteld door</div><div class="val">${auteurValHtml(doc.auteur)}</div></div>`}
          <div><div class="lbl">Datum en tijdstip</div><div class="val">${datumTijdHtml(doc)}</div></div>
        </div>
        <div class="pv-body">
          ${doc.titel ? `<div style="font-size:14px;font-weight:700;margin-bottom:10px">${escapeHtml(doc.titel)}</div>` : ""}
          ${sectiesHtml}
          ${aanvullingenHtml}
          ${linkLine}
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
        ${addAanvullingBtnHtml(doc, session, dossierObj.eenheid)}
        ${canEdit ? `<button class="btn btn-ghost btn-sm" id="copyDiscordBtn">Kopieer Discord-melding</button><button class="btn btn-gold btn-sm" id="editDocBtn">Bewerken</button><button class="btn btn-danger btn-sm" id="delDocBtn">Verwijderen</button>` : ""}
      </div>
    `, true, { geenWijzigingen: true });
    wireFotosGalerij(document.getElementById("modal-root"));
    wireAvatars(document.getElementById("modal-root"));
    document.getElementById("mClose").addEventListener("click", closeModal);
    wireAanvullingenKnoppen(doc, dossierObj, session);
    if (canEdit){
      document.getElementById("copyDiscordBtn").addEventListener("click", (e) => copyToClipboard(genereerDiscordMelding(doc, dossierObj), e.target));
      document.getElementById("editDocBtn").addEventListener("click", () => { closeModal(); openSimpleDocForm(dossierObj, session, doc.type, doc); });
      document.getElementById("delDocBtn").addEventListener("click", () => {
        confirmModal("Dit document verwijderen? Het verdwijnt ook uit de tijdlijn.", () => {
          const live = vindLeefDoc(dossierId, docId);
          if (!live){ closeModal(); render(); return; }
          fotoIdsVanDoc(live.doc).forEach(verwijderFoto);
          live.dossierObj.documenten = live.dossierObj.documenten.filter(x => x.id !== docId);
          logActiviteit(session, `${live.doc.type} verwijderd`, live.dossierObj.naam);
          DB.save(db); render();
        });
      });
    }
    return;
  }
  if (doc.type === "Verhoor-verslag"){
    const secties = doc.secties && doc.secties.length ? doc.secties : [];
    const sectiesHtml = secties.map(s => {
      const fotosHtml = fotosGalerijHtml(s.fotos, "margin-top:10px");
      return `
      <div class="pv-loc">
        ${s.kop ? `<div class="lbl">${s.kop}</div>` : ""}
        <div class="verslag-tekst" style="${s.kop ? "margin-top:8px" : ""}">${renderSectieTekst(s.tekst)}</div>
        ${fotosHtml}
      </div>`;
    }).join("");
    openModal(`
      <div class="modal-head"><h2>${doc.type}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="pv-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${auteurValHtml(doc.auteur)}</div></div>
          <div><div class="lbl">Datum en tijdstip</div><div class="val">${doc.datum || ""}${doc.tijd ? " &middot; " + doc.tijd : ""}${doc.eindTijd ? " &ndash; " + doc.eindTijd : ""}</div></div>
          <div><div class="lbl">Ondervraagde</div><div class="val">${doc.ondervraagde || "&mdash;"} ${doc.hoedanigheid ? `<span class="chip chip-muted-light" style="margin-left:4px">${doc.hoedanigheid}</span>` : ""}</div></div>
        </div>
        <div class="pv-meta">
          <div><div class="lbl">Rechten</div><div class="val">${doc.cautie ? `Ontvangen${doc.cautieTijd ? " om " + doc.cautieTijd : ""}` : "Niet ontvangen"}</div></div>
          <div><div class="lbl">Bijstand advocaat</div><div class="val">${doc.advocaat ? (doc.advocaatNaam || "Ja") : "Nee"}</div></div>
        </div>
        <div class="pv-body">
          ${doc.titel ? `<div style="font-size:14px;font-weight:700;margin-bottom:10px">${escapeHtml(doc.titel)}</div>` : ""}
          ${sectiesHtml}
        </div>
      </div>
      ${canEdit ? `<div style="display:flex;gap:10px;margin-top:16px"><button class="btn btn-ghost btn-sm" id="copyDiscordBtn">Kopieer Discord-melding</button><button class="btn btn-gold btn-sm" id="editDocBtn">Bewerken</button><button class="btn btn-danger btn-sm" id="delDocBtn">Verwijderen</button></div>` : ""}
    `, true, { geenWijzigingen: true });
    wireFotosGalerij(document.getElementById("modal-root"));
    wireAvatars(document.getElementById("modal-root"));
    document.getElementById("mClose").addEventListener("click", closeModal);
    if (canEdit){
      document.getElementById("copyDiscordBtn").addEventListener("click", (e) => copyToClipboard(genereerDiscordMelding(doc, dossierObj), e.target));
      document.getElementById("editDocBtn").addEventListener("click", () => { closeModal(); openVerhoorForm(dossierObj, session, doc.type, doc); });
      document.getElementById("delDocBtn").addEventListener("click", () => {
        confirmModal("Dit document verwijderen? Het verdwijnt ook uit de tijdlijn.", () => {
          const live = vindLeefDoc(dossierId, docId);
          if (!live){ closeModal(); render(); return; }
          fotoIdsVanDoc(live.doc).forEach(verwijderFoto);
          live.dossierObj.documenten = live.dossierObj.documenten.filter(x => x.id !== docId);
          logActiviteit(session, `${live.doc.type} verwijderd`, live.dossierObj.naam);
          DB.save(db); render();
        });
      });
    }
    return;
  }
  if (doc.type === "Beschikbare resultaten" || doc.type === "TAP-dossier" || doc.type === "Bijstandsaanvraag"){
    const rows = doc.rows || [];
    const tableHtml = rows.length ? `
      <div class="pv-loc">
        <div class="lbl">${doc.type === "Bijstandsaanvraag" ? "Gegevens voor de eenheid" : "Resultaten"}</div>
        <table class="simple" style="margin-top:8px">
          <tbody>${rows.map(r => `<tr><td style="font-weight:600;width:40%">${r.label}</td><td>${r.waarde}</td></tr>`).join("")}</tbody>
        </table>
      </div>` : "";
    const aanvullingen = sortChronologisch(doc.aanvullingen || [], x => x.datum, x => x.tijd);
    const aanvullingenHtml = aanvullingenSectieHtml(doc, session, dossierObj.eenheid);
    const linkLine = doc.externLink ? `<div style="margin-top:16px"><a href="${doc.externLink}" target="_blank" rel="noopener">Externe link &rarr;</a></div>` : "";
    const isBijstandDoc = doc.type === "Bijstandsaanvraag";
    openModal(`
      <div class="modal-head"><h2>${doc.type} ${isBijstandDoc ? aeStatusChipHtml(doc) : ""}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="pv-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${auteurValHtml(doc.auteur)}</div></div>
          <div><div class="lbl">Datum en tijdstip</div><div class="val">${datumTijdHtml(doc)}</div></div>
        </div>
        <div class="pv-body">
          ${doc.titel ? `<div style="font-size:14px;font-weight:700;margin-bottom:10px">${escapeHtml(doc.titel)}</div>` : ""}
          ${doc.inhoud ? `<div class="verslag-tekst" style="margin-bottom:${rows.length || aanvullingen.length ? "14px" : "0"}">${renderSectieTekst(doc.inhoud)}</div>` : ""}
          ${tableHtml}
          ${fotosGalerijHtml(doc.foto_s, "margin-top:10px")}
          ${bijstandExtraHtml(doc)}
          ${aanvullingenHtml}
          ${linkLine}
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
        ${isBijstandDoc ? `<button class="btn btn-ghost btn-sm" id="exportDocBtn" title="Dit document apart als PDF exporteren, bv. om door te sturen naar een andere eenheid">Exporteer (PDF)</button>` : ""}
        ${isBijstandDoc && canEdit && !doc.verstuurdNaarAE ? `<button class="btn btn-gold btn-sm" id="verstuurAeBtn" title="Stuurt deze aanvraag door naar de AE-leiding, die ze kan accepteren of afwijzen">Versturen naar AE</button>` : ""}
        ${addAanvullingBtnHtml(doc, session, dossierObj.eenheid)}
        ${canEdit ? `<button class="btn btn-ghost btn-sm" id="copyDiscordBtn">Kopieer Discord-melding</button>` : ""}
        ${canEdit ? `<button class="btn btn-gold btn-sm" id="editDocBtn">Bewerken</button><button class="btn btn-danger btn-sm" id="delDocBtn">Verwijderen</button>` : ""}
      </div>
    `, true, { geenWijzigingen: true });
    wireFotosGalerij(document.getElementById("modal-root"));
    wireAvatars(document.getElementById("modal-root"));
    document.getElementById("mClose").addEventListener("click", closeModal);
    if (isBijstandDoc){
      document.getElementById("exportDocBtn").addEventListener("click", () => exporteerDocumentAlsPdf(doc, dossierObj));
      const verstuurBtn = document.getElementById("verstuurAeBtn");
      if (verstuurBtn) verstuurBtn.addEventListener("click", () => {
        confirmModal("Deze bijstandsaanvraag doorsturen naar AE? De AE-leiding kan ze nadien accepteren of afwijzen.", () => {
          closeModal();
          verstuurBijstandsaanvraagNaarAE(doc, dossierObj, session);
        }, "Versturen", "positief");
      });
    }
    wireAanvullingenKnoppen(doc, dossierObj, session);
    if (canEdit){
      document.getElementById("copyDiscordBtn").addEventListener("click", (e) => copyToClipboard(genereerDiscordMelding(doc, dossierObj), e.target));
      document.getElementById("editDocBtn").addEventListener("click", () => { closeModal(); openResultatenForm(dossierObj, session, doc.type, doc); });
      document.getElementById("delDocBtn").addEventListener("click", () => {
        confirmModal("Dit document verwijderen? Het verdwijnt ook uit de tijdlijn.", () => {
          const live = vindLeefDoc(dossierId, docId);
          if (!live){ closeModal(); render(); return; }
          fotoIdsVanDoc(live.doc).forEach(verwijderFoto);
          live.dossierObj.documenten = live.dossierObj.documenten.filter(x => x.id !== docId);
          logActiviteit(session, `${live.doc.type} verwijderd`, live.dossierObj.naam);
          DB.save(db); render();
        });
      });
    }
    return;
  }
  // generic document: datum/tijd/auteur, met externe link (enkel leiding kan bewerken)
  const linkBlock = canEdit
    ? `<div class="field"><label>Externe link (Google Doc/Sheet)</label><input id="linkInput" value="${doc.externLink || ""}" placeholder="https://docs.google.com/..."></div>
       <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveLink">Opslaan</button><button class="btn btn-danger" id="delDocBtn2">Verwijderen</button></div>`
    : (doc.externLink ? `<div class="field"><label>Externe link</label><a href="${doc.externLink}" target="_blank" rel="noopener">${doc.externLink}</a></div>` : "");
  openModal(`
    <div class="modal-head"><h2>${doc.type}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div style="font-size:13px;margin-bottom:10px">${escapeHtml(doc.titel)}</div>
    <div class="muted" style="font-size:12px;margin-bottom:16px">${datumTijdHtml(doc)} &middot; ${doc.auteur || ""}</div>
    ${linkBlock}
  `, false, { geenWijzigingen: !canEdit });
  document.getElementById("mClose").addEventListener("click", closeModal);
  if (canEdit){
    document.getElementById("saveLink").addEventListener("click", () => {
      const live = vindLeefDoc(dossierId, docId);
      if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      live.doc.externLink = document.getElementById("linkInput").value.trim();
      DB.save(db);
      closeModal();
      render();
    });
    document.getElementById("delDocBtn2").addEventListener("click", () => {
      confirmModal("Dit document verwijderen? Het verdwijnt ook uit de tijdlijn.", () => {
        const live = vindLeefDoc(dossierId, docId);
        if (!live){ closeModal(); render(); return; }
        fotoIdsVanDoc(live.doc).forEach(verwijderFoto);
        live.dossierObj.documenten = live.dossierObj.documenten.filter(x => x.id !== docId);
        logActiviteit(session, `${live.doc.type} verwijderd`, live.dossierObj.naam);
        DB.save(db); render();
      });
    });
  }
}

/* ---------------- dossier exporteren als PDF (print-weergave) ---------------- */
// Rendert &eacute;&eacute;n document als een afdrukbaar, los "pv-doc"-blok (zelfde opbouw/branches als
// openDocDetail, maar zonder modal-wrapper en zonder knoppen) &mdash; hergebruikt voor de volledige
// dossier-export hieronder.
function docExportHtml(doc, dossierObj){
  if (doc.tijdstippen){
    const rowsLabel = tussenkomstRowsInfo(doc.type).label;
    const tijHtml = doc.tijdstippen.map(t => `
      <div style="display:flex;gap:10px;align-items:baseline;margin-bottom:6px">
        <span class="mono" style="font-size:12px;color:var(--gold);min-width:46px">${t.tijd || "&ndash;"}</span>
        <span style="font-size:13px">${t.label || ""}</span>
      </div>`).join("");
    const rowsHtml = (doc.rows || []).length ? `
      <div class="pv-loc">
        <div class="lbl">${rowsLabel}</div>
        <table class="simple" style="margin-top:8px">
          <tbody>${doc.rows.map(r => `<tr><td style="font-weight:600;width:40%">${r.label}</td><td>${r.waarde}</td></tr>`).join("")}</tbody>
        </table>
      </div>` : "";
    return `
      <div class="pv-doc export-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${doc.auteur}</div></div>
          <div><div class="lbl">Datum</div><div class="val">${doc.datum}</div></div>
          <div><div class="lbl">Postcode</div><div class="val">${doc.postcode || "&mdash;"}</div></div>
        </div>
        <div class="pv-body">
          <div class="pv-loc">
            <div class="lbl">Tijdstippen</div>
            <div style="margin-top:8px">${tijHtml || `<span class="muted" style="font-size:12px">Geen tijdstippen genoteerd.</span>`}</div>
          </div>
          ${doc.bevindingen ? `<div class="pv-loc"><div class="lbl">Bevindingen</div><div class="verslag-tekst" style="margin-top:8px">${renderSectieTekst(doc.bevindingen)}</div></div>` : ""}
          ${rowsHtml}
          ${aanvullingenSectieHtml(doc)}
        </div>
      </div>`;
  }
  if (doc.locaties){
    const showSpecBadge = doc.specialisatie && !doc.type.toUpperCase().startsWith(doc.specialisatie.toUpperCase());
    const locsHtml = sortChronologisch(doc.locaties, x => x.datum, x => x.tijd).map((l, i) => `
      <div class="pv-loc">
        <div class="lbl">Locatie ${i + 1} &middot; postcode ${l.postcode}</div>
        <div style="font-size:11px;color:#8a90a3;margin-bottom:10px">${l.datum} &middot; ${l.tijd}</div>
        <div class="verslag-tekst">${renderSectieTekst(l.tekst)}</div>
      </div>`).join("");
    return `
      <div class="pv-doc export-doc">
        ${pvHeadHtml(doc, dossierObj, showSpecBadge ? ` <span style="font-size:10px;font-weight:700;border:1px solid #b08a3e;color:#b08a3e;border-radius:999px;padding:2px 10px;margin-left:8px;vertical-align:middle">${doc.specialisatie}</span>` : "")}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${doc.auteur}</div></div>
          <div><div class="lbl">Aantal locaties</div><div class="val">${doc.locaties.length}</div></div>
        </div>
        <div class="pv-body">${locsHtml}${aanvullingenSectieHtml(doc)}</div>
      </div>`;
  }
  if (SIMPLE_DOC_TYPES.includes(doc.type)){
    const linkLine = doc.externLink ? `<div style="margin-top:16px"><a href="${doc.externLink}" target="_blank" rel="noopener">Externe link &rarr;</a></div>` : "";
    const secties = doc.secties && doc.secties.length ? doc.secties : (doc.inhoud ? [{ kop: "", tekst: doc.inhoud }] : []);
    const sectiesHtml = secties.map(s => {
      const lblDelen = [];
      if (s.kop) lblDelen.push(s.kop);
      if (s.postcode) lblDelen.push("postcode " + s.postcode);
      const lbl = lblDelen.join(" &middot; ");
      const fotosHtml = fotosGalerijHtml(s.fotos, "margin-top:10px");
      return `
      <div class="pv-loc">
        ${lbl ? `<div class="lbl">${lbl}</div>` : ""}
        <div class="verslag-tekst" style="${lbl ? "margin-top:8px" : ""}">${renderSectieTekst(s.tekst)}</div>
        ${fotosHtml}
      </div>`;
    }).join("");
    return `
      <div class="pv-doc export-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          ${doc.type === "Opdracht" && dossierObj.eenheid === "ae" ? `<div><div class="lbl">Afkomstig van</div><div class="val">${doc.afkomstigVan || ""}</div></div><div><div class="lbl">Geregistreerd door</div><div class="val">${doc.auteur || ""}</div></div>` : doc.type === "Opdracht" ? `<div><div class="lbl">Afkomstig van</div><div class="val">${doc.afkomstigVan || ""}</div></div>` : `<div><div class="lbl">Opgesteld door</div><div class="val">${doc.auteur || ""}</div></div>`}
          <div><div class="lbl">Datum en tijdstip</div><div class="val">${datumTijdHtml(doc)}</div></div>
        </div>
        <div class="pv-body">
          ${doc.titel ? `<div style="font-size:14px;font-weight:700;margin-bottom:10px">${escapeHtml(doc.titel)}</div>` : ""}
          ${sectiesHtml}
          ${aanvullingenSectieHtml(doc)}
          ${linkLine}
        </div>
      </div>`;
  }
  if (doc.type === "Beschikbare resultaten" || doc.type === "TAP-dossier" || doc.type === "Bijstandsaanvraag"){
    const rows = doc.rows || [];
    const tableHtml = rows.length ? `
      <div class="pv-loc">
        <div class="lbl">${doc.type === "Bijstandsaanvraag" ? "Gegevens voor de eenheid" : "Resultaten"}</div>
        <table class="simple" style="margin-top:8px">
          <tbody>${rows.map(r => `<tr><td style="font-weight:600;width:40%">${r.label}</td><td>${r.waarde}</td></tr>`).join("")}</tbody>
        </table>
      </div>` : "";
    const aanvullingen = sortChronologisch(doc.aanvullingen || [], x => x.datum, x => x.tijd);
    const aanvullingenHtml = aanvullingen.length ? `
      <div class="hint" style="margin:16px 0 8px">Aanvullingen</div>
      ${aanvullingen.map(a => `
        <div class="pv-loc">
          <div style="font-size:11px;color:#8a90a3;margin-bottom:6px">${a.datum} &middot; ${a.tijd || ""} ${a.auteur ? "&middot; " + a.auteur : ""}</div>
          <div class="verslag-tekst">${renderSectieTekst(a.tekst)}</div>
          ${fotosGalerijHtml(a.foto_s, "margin-top:10px")}
        </div>`).join("")}
    ` : "";
    const linkLine = doc.externLink ? `<div style="margin-top:16px"><a href="${doc.externLink}" target="_blank" rel="noopener">Externe link &rarr;</a></div>` : "";
    return `
      <div class="pv-doc export-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${doc.auteur || ""}</div></div>
          <div><div class="lbl">Datum en tijdstip</div><div class="val">${datumTijdHtml(doc)}</div></div>
        </div>
        <div class="pv-body">
          ${doc.titel ? `<div style="font-size:14px;font-weight:700;margin-bottom:10px">${escapeHtml(doc.titel)}</div>` : ""}
          ${doc.inhoud ? `<div class="verslag-tekst" style="margin-bottom:${rows.length || aanvullingen.length ? "14px" : "0"}">${renderSectieTekst(doc.inhoud)}</div>` : ""}
          ${tableHtml}
          ${fotosGalerijHtml(doc.foto_s, "margin-top:10px")}
          ${bijstandExtraHtml(doc)}
          ${aanvullingenHtml}
          ${linkLine}
        </div>
      </div>`;
  }
  if (doc.type === "Verhoor-verslag"){
    const secties = doc.secties && doc.secties.length ? doc.secties : [];
    const sectiesHtml = secties.map(s => {
      const fotosHtml = fotosGalerijHtml(s.fotos, "margin-top:10px");
      return `
      <div class="pv-loc">
        ${s.kop ? `<div class="lbl">${s.kop}</div>` : ""}
        <div class="verslag-tekst" style="${s.kop ? "margin-top:8px" : ""}">${renderSectieTekst(s.tekst)}</div>
        ${fotosHtml}
      </div>`;
    }).join("");
    return `
      <div class="pv-doc export-doc">
        ${pvHeadHtml(doc, dossierObj)}
        ${aanwezigenMetaHtml(doc, dossierObj.eenheid)}
        <div class="pv-meta">
          <div><div class="lbl">Opgesteld door</div><div class="val">${doc.auteur || ""}</div></div>
          <div><div class="lbl">Datum en tijdstip</div><div class="val">${doc.datum || ""}${doc.tijd ? " &middot; " + doc.tijd : ""}${doc.eindTijd ? " &ndash; " + doc.eindTijd : ""}</div></div>
          <div><div class="lbl">Ondervraagde</div><div class="val">${doc.ondervraagde || "&mdash;"}${doc.hoedanigheid ? " (" + doc.hoedanigheid + ")" : ""}</div></div>
        </div>
        <div class="pv-meta">
          <div><div class="lbl">Rechten</div><div class="val">${doc.cautie ? `Ontvangen${doc.cautieTijd ? " om " + doc.cautieTijd : ""}` : "Niet ontvangen"}</div></div>
          <div><div class="lbl">Bijstand advocaat</div><div class="val">${doc.advocaat ? (doc.advocaatNaam || "Ja") : "Nee"}</div></div>
        </div>
        <div class="pv-body">
          ${doc.titel ? `<div style="font-size:14px;font-weight:700;margin-bottom:10px">${escapeHtml(doc.titel)}</div>` : ""}
          ${sectiesHtml}
        </div>
      </div>`;
  }
  // generieke/legacy documenten (enkel titel + link)
  return `
    <div class="pv-doc export-doc">
      <div class="pv-head"><div class="pv-head-row"><div style="flex:1"><div class="pv-eyebrow">${(dossierObj && dossierObj.eenheid) === "ae" ? "AE" : "Recherche"} &middot; BelgiëPD</div><h3>${doc.type.toUpperCase()}</h3></div></div></div>
      <div class="pv-body">
        <div style="font-size:13px;margin-bottom:10px">${doc.titel || ""}</div>
        <div class="muted" style="font-size:12px">${datumTijdHtml(doc)} &middot; ${doc.auteur || ""}</div>
        ${doc.externLink ? `<div style="margin-top:16px"><a href="${doc.externLink}" target="_blank" rel="noopener">Externe link &rarr;</a></div>` : ""}
      </div>
    </div>`;
}
// Bouwt een volledige, zelfstandige afdruk-/exportpagina voor een dossier: koptekst, kerngegevens,
// samenvatting, betrokkenen en de volledige chronologie &mdash; bedoeld om via window.print() als PDF
// op te slaan, zodat de korpsleiding het hele dossier in &eacute;&eacute;n document kan inkijken.
function genereerDossierExportHtml(d, session){
  const logoUrl = new URL((d.eenheid || "recherche") === "ae" ? "assets/ae_logo.png" : "assets/logo.png", location.href).href;
  const styleUrl = new URL("style.css", location.href).href;
  const betrokkenenHtml = d.betrokkenen.length ? `
    <table class="simple" style="width:100%;margin-top:8px">
      <tbody>
        ${sortBetrokkenen(d.betrokkenen).map(b => `<tr><td style="font-weight:600;width:28%">${escapeHtml(b.naam)}</td><td style="width:18%">${b.tag}</td><td>${b.detail || ""}</td></tr>`).join("")}
      </tbody>
    </table>` : `<div class="muted" style="font-size:13px">Geen betrokkenen geregistreerd.</div>`;
  const voertuigenHtml = (d.voertuigen || []).length ? `
    <table class="simple" style="width:100%;margin-top:8px">
      <tbody>
        ${d.voertuigen.map(v => `<tr><td style="font-weight:600;width:22%">${v.kenteken || "&mdash;"}</td><td style="width:28%">${v.merkModel}${v.kleur ? " &middot; " + v.kleur : ""}</td><td>${v.betrokkeneNaam || ""}</td></tr>`).join("")}
      </tbody>
    </table>` : `<div class="muted" style="font-size:13px">Geen voertuigen geregistreerd.</div>`;
  const chronologisch = sortChronologisch(d.documenten, x => x.datum, x => x.tijd);
  const documentenHtml = chronologisch.length
    ? chronologisch.map(doc => docExportHtml(doc, d)).join("")
    : `<div class="muted" style="font-size:13px">Nog geen documenten in dit dossier.</div>`;
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<title>Dossier-export &ndash; ${escapeHtml(d.naam)}</title>
<link rel="stylesheet" href="${styleUrl}">
<style>
  body{background:#fff; color:#20242e; padding:0}
  .export-wrap{max-width:860px; margin:0 auto; padding:32px 24px 60px}
  .export-toolbar{display:flex; justify-content:flex-end; gap:10px; margin-bottom:20px}
  .export-doc{margin-bottom:22px; break-inside:avoid}
  .export-dossierhead{display:flex; align-items:center; gap:16px; margin-bottom:22px}
  .export-dossierhead img{height:48px}
  .export-meta-table{width:100%; border-collapse:collapse; margin-bottom:18px}
  .export-meta-table td{padding:6px 10px; font-size:13px; border-bottom:1px solid #e3e3e8; color:#20242e}
  .export-meta-table td:first-child{font-weight:700; width:220px; color:#555}
  .export-wrap table.simple td{color:#20242e; border-top:1px solid #e9ebf1}
  .export-wrap .muted{color:#6b7184}
  .export-wrap .section-title{color:#141822}
  @media print{
    .export-toolbar{display:none}
    .export-wrap{padding:0; max-width:none}
    body{background:#fff}
  }
</style>
</head>
<body>
  <div class="export-wrap">
    <div class="export-toolbar">
      <button class="btn btn-gold" onclick="window.print()">Afdrukken / Opslaan als PDF</button>
    </div>
    <div class="export-dossierhead">
      <img src="${logoUrl}" alt="">
      <div>
        <div class="pv-eyebrow">${(d.eenheid || "recherche") === "ae" ? "AE" : "Recherche"} &middot; BelgiëPD &middot; Volledig dossier-export</div>
        <h2 style="margin:2px 0 0">${escapeHtml(d.naam)}</h2>
      </div>
    </div>
    <table class="export-meta-table">
      <tbody>
        <tr><td>Type delict</td><td>${d.typeDelict || ""}</td></tr>
        <tr><td>Status</td><td>${d.status === "open" ? "Open" : "Gesloten"}${d.opsporing ? " &middot; actieve opsporing" : ""}</td></tr>
        <tr><td>Verantwoordelijke</td><td>${d.verantwoordelijke || ""}</td></tr>
        <tr><td>Datum geopend</td><td>${d.datumGeopend || ""}</td></tr>
        <tr><td>Datum export</td><td>${new Date().toLocaleString("nl-BE")}</td></tr>
      </tbody>
    </table>
    <div class="section-title">Samenvatting</div>
    <div class="muted verslag-tekst" style="margin-bottom:22px">${renderSectieTekst(d.samenvatting || "")}</div>
    <div class="section-title">Betrokkenen</div>
    <div style="margin-bottom:22px">${betrokkenenHtml}</div>
    <div class="section-title">Voertuigen</div>
    <div style="margin-bottom:22px">${voertuigenHtml}</div>
    <div class="section-title" style="margin-bottom:10px">Chronologisch verloop</div>
    ${documentenHtml}
  </div>
</body>
</html>`;
}
function exporteerDossierAlsPdf(d, session){
  // window.open() gebeurt bewust meteen, synchroon binnen de kliklus-afhandeling &mdash; wacht je
  // hier eerst op (asynchroon) foto's ophalen, dan ziet de browser dit niet meer als een rechtstreeks
  // gevolg van de gebruikersklik en blokkeert hij het nieuwe venster als pop-up.
  const win = window.open("", "_blank");
  if (!win){
    alert("Kon geen nieuw venster openen. Controleer of pop-ups toegelaten zijn voor deze site.");
    return;
  }
  win.document.write("<p style=\"font-family:sans-serif;padding:40px;color:#444\">Document wordt voorbereid&hellip;</p>");
  const html = genereerDossierExportHtml(d, session);
  vervangFotoRefsVoorExport(html).then(finaleHtml => {
    win.document.open();
    win.document.write(finaleHtml);
    win.document.close();
  });
}
// Bouwt een zelfstandige afdruk-/exportpagina voor &eacute;&eacute;n enkel document (bv. een
// Bijstandsaanvraag), zodat dit apart doorgestuurd kan worden &mdash; bv. naar de leiding van een
// andere eenheid &mdash; zonder het volledige dossier te moeten delen.
function genereerDocumentExportHtml(doc, dossierObj){
  const logoUrl = new URL((dossierObj.eenheid || "recherche") === "ae" ? "assets/ae_logo.png" : "assets/logo.png", location.href).href;
  const styleUrl = new URL("style.css", location.href).href;
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<title>${doc.type} &ndash; ${escapeHtml(dossierObj.naam)}</title>
<link rel="stylesheet" href="${styleUrl}">
<style>
  body{background:#fff; color:#20242e; padding:0}
  .export-wrap{max-width:860px; margin:0 auto; padding:32px 24px 60px}
  .export-toolbar{display:flex; justify-content:flex-end; gap:10px; margin-bottom:20px}
  .export-doc{margin-bottom:22px; break-inside:avoid}
  .export-dossierhead{display:flex; align-items:center; gap:16px; margin-bottom:22px}
  .export-dossierhead img{height:48px}
  .export-meta-table{width:100%; border-collapse:collapse; margin-bottom:18px}
  .export-meta-table td{padding:6px 10px; font-size:13px; border-bottom:1px solid #e3e3e8; color:#20242e}
  .export-meta-table td:first-child{font-weight:700; width:220px; color:#555}
  .export-wrap table.simple td{color:#20242e; border-top:1px solid #e9ebf1}
  .export-wrap .muted{color:#6b7184}
  .export-wrap .section-title{color:#141822}
  @media print{
    .export-toolbar{display:none}
    .export-wrap{padding:0; max-width:none}
    body{background:#fff}
  }
</style>
</head>
<body>
  <div class="export-wrap">
    <div class="export-toolbar">
      <button class="btn btn-gold" onclick="window.print()">Afdrukken / Opslaan als PDF</button>
    </div>
    <div class="export-dossierhead">
      <img src="${logoUrl}" alt="">
      <div>
        <div class="pv-eyebrow">${(dossierObj.eenheid || "recherche") === "ae" ? "AE" : "Recherche"} &middot; BelgiëPD &middot; Document-export</div>
        <h2 style="margin:2px 0 0">${doc.type}</h2>
      </div>
    </div>
    <table class="export-meta-table">
      <tbody>
        <tr><td>Dossier</td><td>${escapeHtml(dossierObj.naam)}</td></tr>
        <tr><td>Datum export</td><td>${new Date().toLocaleString("nl-BE")}</td></tr>
      </tbody>
    </table>
    ${docExportHtml(doc, dossierObj)}
  </div>
</body>
</html>`;
}
function exporteerDocumentAlsPdf(doc, dossierObj){
  // Zie exporteerDossierAlsPdf hierboven: window.open() gebeurt bewust meteen/synchroon, vóór het
  // (asynchrone) ophalen van eventuele ingevoegde afbeeldingen, om pop-upblokkering te vermijden.
  const win = window.open("", "_blank");
  if (!win){
    alert("Kon geen nieuw venster openen. Controleer of pop-ups toegelaten zijn voor deze site.");
    return;
  }
  win.document.write("<p style=\"font-family:sans-serif;padding:40px;color:#444\">Document wordt voorbereid&hellip;</p>");
  const html = genereerDocumentExportHtml(doc, dossierObj);
  vervangFotoRefsVoorExport(html).then(finaleHtml => {
    win.document.open();
    win.document.write(finaleHtml);
    win.document.close();
  });
}

/* ---------------- document toevoegen: type kiezen ---------------- */
const SIMPLE_DOC_TYPES = ["Melding", "Algemeen verslag", "Bijkomende informatie", "Opdracht", "Briefing"];
const VERSLAG_DOC_TYPES = ["OBN-verslag", "CSI-verslag", "GO-verslag"];
// Labels/hints voor de "rows"-lijst en de tijdstip-placeholder van een tussenkomst-document
// (openTussenkomstForm/openDocDetail/docExportHtml): per type anders, want een CSI-verslag
// registreert sporen, een GO-verslag inbeslagnames, en een AE Actie-verslag (debriefing) het
// resultaat/de vaststellingen van de actie zelf. GO-verslag dient ook als terugvaloptie voor een
// eventueel ouder/onbekend tussenkomst-type.
const TUSSENKOMST_ROWS_INFO = {
  "CSI-verslag": { label: "Sporen", hint: "Label / omschrijving per aangetroffen spoor", placeholderLabel: "", placeholderWaarde: "", tijPlaceholder: "" },
  "GO-verslag": { label: "Inbeslagname", hint: "Label / omschrijving per in beslag genomen goed", placeholderLabel: "", placeholderWaarde: "", tijPlaceholder: "" },
  "Actie-verslag": { label: "Resultaat", hint: "Label / omschrijving per vaststelling of resultaat van de actie", placeholderLabel: "", placeholderWaarde: "", tijPlaceholder: "" }
};
function tussenkomstRowsInfo(type){
  return TUSSENKOMST_ROWS_INFO[type] || TUSSENKOMST_ROWS_INFO["GO-verslag"];
}

// Bepaalt, in vaste volgorde, welke documenttypes deze gebruiker mag kiezen voor dit dossier.
function getAvailableDocTypes(session, dossierObj){
  const admin = isAdmin(session);
  const eenheid = (dossierObj && dossierObj.eenheid) || "recherche";
  if (eenheid === "ae"){
    // AE-dossiers hebben eigen documenttypes: de Briefing (titel + secties met tekst/foto's, plus
    // een optionele externe link), de Opdracht (formele opdracht voor een arrestatie/interventie,
    // die &mdash; anders dan bij de Recherche &mdash; van eender wie kan komen, dus met een vrij
    // invulbaar "Afkomstig van"-veld i.p.v. een vaste PDK/onderzoeksrechter-keuzelijst; zie
    // openSimpleDocForm) en het Actie-verslag (debriefing na afloop van een actie: tijdstippen,
    // bevindingen en een rij-lijst met resultaat/vaststellingen, foto's en aanwezigen &mdash;
    // zelfde opbouw als een CSI/GO-verslag bij de Recherche, zie openTussenkomstForm). Recherche-
    // documenttypes zijn hier niet beschikbaar; die blijven exclusief voor Recherche-dossiers (zie
    // hieronder).
    const at = toewijzingVoorEenheid(session, "ae");
    const aeLeiding = !!(at && at.rol === "leiding");
    return [
      { type: "Briefing", kind: "simple", label: "Briefing", visible: true },
      { type: "Opdracht", kind: "simple", label: "Opdracht &ndash; arrestatie/interventie", visible: admin || aeLeiding },
      { type: "Actie-verslag", kind: "tussenkomst", label: "Actie-verslag (debriefing)", visible: true }
    ].filter(x => x.visible);
  }
  // Hieronder enkel voor Recherche-documenten, dus de rol/specialisaties van de Recherche-toewijzing
  // van deze sessie (een lid dat ook AE-toewijzingen heeft, telt hier enkel mee via zijn Recherche-kant).
  const rt = toewijzingVoorEenheid(session, "recherche");
  const leiding = !!(rt && rt.rol === "leiding");
  const hoofdrechercheur = !!(rt && rt.rol === "hoofdrechercheur");
  const specs = (rt && rt.specialisaties) || [];
  return [
    { type: "Melding", kind: "simple", label: "Melding", visible: admin || leiding },
    { type: "Algemeen verslag", kind: "simple", label: "Algemeen verslag", visible: true },
    { type: "Bijkomende informatie", kind: "simple", label: "Bijkomende informatie", visible: true },
    { type: "OBN-verslag", kind: "verslag", label: "OBN-verslag", visible: admin || specs.includes("OBN") },
    { type: "CSI-verslag", kind: "tussenkomst", label: "CSI-verslag", visible: admin || specs.includes("CSI") },
    { type: "GO-verslag", kind: "tussenkomst", label: "GO-verslag", visible: admin || specs.includes("GO") },
    { type: "Opdracht", kind: "simple", label: "Opdracht &ndash; Procureur des Konings / Onderzoeksrechter", visible: admin },
    { type: "Verhoor-verslag", kind: "verhoor", label: "Verhoor-verslag", visible: true },
    { type: "Beschikbare resultaten", kind: "resultaten", label: "Beschikbare resultaten", visible: admin },
    { type: "TAP-dossier", kind: "resultaten", label: "TAP-dossier", visible: admin },
    { type: "Bijstandsaanvraag", kind: "resultaten", label: "Bijstandsaanvraag", visible: admin || leiding || hoofdrechercheur }
  ].filter(x => x.visible);
}

function openDocTypePicker(dossierObj, session){
  const options = getAvailableDocTypes(session, dossierObj);
  openModal(`
    <div class="modal-head"><h2>Document toevoegen</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div class="hint" style="margin-bottom:14px">Kies het type document</div>
    <div style="display:flex;flex-direction:column;gap:8px">
      ${options.map(o => `<button class="btn btn-ghost" data-t="${o.type}" data-k="${o.kind}" style="justify-content:flex-start">${o.label}</button>`).join("")}
    </div>
  `, false, { geenWijzigingen: true });
  document.getElementById("mClose").addEventListener("click", closeModal);
  document.querySelectorAll("[data-t]").forEach(btn => btn.addEventListener("click", () => {
    const type = btn.dataset.t, kind = btn.dataset.k;
    closeModal();
    if (kind === "verslag") openVerslagForm(dossierObj, session, type);
    else if (kind === "tussenkomst") openTussenkomstForm(dossierObj, session, type);
    else if (kind === "resultaten") openResultatenForm(dossierObj, session, type);
    else if (kind === "verhoor") openVerhoorForm(dossierObj, session, type);
    else openSimpleDocForm(dossierObj, session, type);
  }));
}

// De auteur is altijd de ingelogde gebruiker; enkel een admin mag dit veld overschrijven (bv. om historisch in te voeren).
function auteurFieldHtml(session, value){
  if (isAdmin(session)) return `<div class="field"><label>Auteur</label><input id="fAuteur" value="${value}"></div>`;
  return `<div class="field"><label>Auteur</label><input id="fAuteur" value="${escapeHtml(session.naam)}" disabled style="opacity:.55;cursor:not-allowed"></div>`;
}
function readAuteur(session){
  return isAdmin(session) ? document.getElementById("fAuteur").value.trim() : session.naam;
}

/* ---------------- document toevoegen: eenvoudige types ---------------- */
// Zelfde opbouw als de OBN/CSI/GO-verslagen (openVerslagForm): een herhaalbare lijst van blokken
// in plaats van één groot tekstveld, zodat een verslag met meerdere vaststellingen/stappen even
// gestructureerd kan zijn als een echt PV, zonder een vaste structuur op te leggen.
function openSimpleDocForm(dossierObj, session, type, existingDoc){
  pendingVerwijderdeFotoIds = [];
  // Enkel de ID's vasthouden, niet de objecten zelf: dit formulier kan lang openstaan terwijl de
  // live db intussen door een ander/eigen tabblad vervangen wordt (onSnapshot), waardoor dossierObj/
  // existingDoc stale zouden zijn. Bij het opslaan wordt hieronder altijd opnieuw opgezocht.
  const dossierId = dossierObj.id;
  const existingDocId = existingDoc ? existingDoc.id : null;
  const isEdit = !!existingDoc;
  // Een Opdracht bij een AE-dossier komt &mdash; anders dan bij de Recherche (altijd PDK/
  // onderzoeksrechter) &mdash; van eender wie (PDK, onderzoeksrechter, Recherche-leiding, AE-leiding
  // zelf, ...), dus daar is "Afkomstig van" een vrij invulbaar tekstveld i.p.v. een vaste
  // keuzelijst, en tonen we (anders dan bij de Recherche) wel een auteur-veld: wie dit hier
  // geregistreerd heeft.
  const isAeOpdracht = type === "Opdracht" && dossierObj.eenheid === "ae";
  // Aanwezigen enkel tonen bij de echte verslagen (Algemeen verslag / Bijkomende informatie),
  // niet bij een loutere Melding of een Opdracht van PDK/onderzoeksrechter.
  const toontAanwezigen = type === "Algemeen verslag" || type === "Bijkomende informatie";
  // Postcode per sectie (optioneel) bij Melding / Algemeen verslag / Bijkomende informatie, zodat
  // dit ook op de dossierkaart verschijnt &mdash; niet bij een Opdracht (die komt van PDK/
  // onderzoeksrechter en heeft geen eigen locatie).
  const toontPostcode = type === "Melding" || type === "Algemeen verslag" || type === "Bijkomende informatie";
  // Een optionele externe link (bv. naar een briefing-PowerPoint) enkel bij Briefing, naast de
  // native secties-opbouw hieronder &mdash; zelfde "externLink"-veld als bij Beschikbare resultaten/
  // TAP-dossier/Bijstandsaanvraag, zodat de detailweergave (linkLine) dit automatisch oppikt.
  const toontExternLink = type === "Briefing";
  const bestaandeSecties = existingDoc && existingDoc.secties && existingDoc.secties.length
    ? existingDoc.secties.map((s, i) => ({ kop: s.kop || "", tekst: s.tekst || "", postcode: s.postcode || "", fotos: (s.fotos || []).slice(), open: existingDoc.secties.length === 1 || i === 0 }))
    : [{ kop: "", tekst: (existingDoc && existingDoc.inhoud) || "", postcode: "", fotos: [], open: true }];
  const state = {
    auteur: (existingDoc && existingDoc.auteur) || session.naam,
    datum: (existingDoc && existingDoc.datum) || "",
    tijd: (existingDoc && existingDoc.tijd) || "",
    titel: (existingDoc && existingDoc.titel) || "",
    afkomstigVan: (existingDoc && existingDoc.afkomstigVan) || (isAeOpdracht ? "" : "Procureur des Konings"),
    secties: bestaandeSecties,
    aanwezigen: (existingDoc && existingDoc.aanwezigen) || [],
    externLink: (existingDoc && existingDoc.externLink) || ""
  };

  function render_(){
    const afkomstigVeld = isAeOpdracht ? `
      <div class="field"><label>Afkomstig van</label>
        <input id="fAfkomstig" value="${state.afkomstigVan}">
      </div>` : (type === "Opdracht" ? `
      <div class="field"><label>Afkomstig van</label>
        <select id="fAfkomstig">
          <option value="Procureur des Konings" ${state.afkomstigVan === "Procureur des Konings" ? "selected" : ""}>Procureur des Konings</option>
          <option value="Onderzoeksrechter" ${state.afkomstigVan === "Onderzoeksrechter" ? "selected" : ""}>Onderzoeksrechter</option>
        </select>
      </div>` : "");
    const sectiesHtml = state.secties.map((s, i) => `
      <div class="locblock${s.open ? " is-open" : ""}" data-i="${i}">
        <div class="sec-header" data-i="${i}">
          <span class="sec-toggle-icon">&#9656;</span>
          <div class="hint" style="text-transform:uppercase;font-weight:700;flex:1">Sectie ${i + 1}${!s.open && s.kop ? " &mdash; " + escapeHtml(s.kop) : ""}</div>
          <span class="sec-move-btn sec-move-up${i === 0 ? " is-disabled" : ""}" data-i="${i}" title="Naar boven">&#8593;</span>
          <span class="sec-move-btn sec-move-down${i === state.secties.length - 1 ? " is-disabled" : ""}" data-i="${i}" title="Naar onder">&#8595;</span>
          ${state.secties.length > 1 ? `<span class="loc-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600">Verwijderen</span>` : ""}
        </div>
        ${s.open ? `
        <div class="row2">
          <div class="field" style="${toontPostcode ? "" : "grid-column:1/-1"}"><label>Kop (optioneel)</label><input class="sec-kop" data-i="${i}" value="${s.kop}"></div>
          ${toontPostcode ? `<div class="field"><label>Postcode (optioneel)</label><input class="sec-postcode" data-i="${i}" value="${s.postcode}" placeholder="Bv. 2000"></div>` : ""}
        </div>
        <div class="field"><label>Tekst</label>
          <div class="sec-quill" data-i="${i}"></div>
          <textarea class="sec-tekst sec-tekst-fallback" data-i="${i}" rows="4" style="resize:vertical;display:none">${escapeHtml(s.tekst)}</textarea>
        </div>
        <div class="field"><label>Foto's (optioneel)</label>
          <div class="sec-fotos-wrap" data-i="${i}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
        </div>` : ""}
      </div>
    `).join("");

    modalBody.innerHTML = `
      <div class="modal-head"><h2>${type} ${isEdit ? "bewerken" : "toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
      ${type === "Opdracht" && !isAeOpdracht ? "" : auteurFieldHtml(session, state.auteur)}
      <div class="row2">
        <div class="field"><label>Datum</label><input class="mono" id="fDatum" value="${state.datum}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
        <div class="field"><label>Tijdstip</label><input class="mono" id="fTijd" value="${state.tijd}" placeholder="UU:MM" maxlength="5"></div>
      </div>
      ${afkomstigVeld}
      <div class="field"><label>Titel / korte omschrijving</label><input id="fTitel" value="${escapeHtml(state.titel)}" placeholder="Verschijnt zo in de tijdlijn"></div>
      ${state.secties.length > 1 ? `
      <div class="row" style="margin-bottom:10px">
        <div></div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-ghost btn-sm" id="allesOpenBtn">Alles openen</button>
          <button type="button" class="btn btn-ghost btn-sm" id="allesDichtBtn">Alles sluiten</button>
        </div>
      </div>` : ""}
      <div id="sectiesWrap">${sectiesHtml}</div>
      <button class="btn btn-ghost btn-sm" id="addSecBtn" style="margin:8px 0 18px">+ Sectie toevoegen</button>
      ${toontAanwezigen ? aanwezigenFieldHtml(state.aanwezigen, dossierObj.eenheid) : ""}
      ${toontExternLink ? `<div class="field"><label>Externe link (optioneel)</label><input id="fLink" value="${state.externLink}" placeholder="https://..."></div>` : ""}
      <button class="btn btn-gold" id="saveSimpleDoc" style="width:100%;justify-content:center;margin-top:14px">${isEdit ? "Wijzigingen opslaan" : "Opslaan in dossier " + dossierObj.naam}</button>
    `;
    wireEvents();
  }

  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    modalBody.querySelectorAll(".sec-header").forEach(h => h.addEventListener("click", () => {
      const i = +h.dataset.i;
      const wasOpen = state.secties[i].open;
      state.secties.forEach(s => s.open = false);
      state.secties[i].open = !wasOpen;
      render_();
    }));
    const allesOpenBtn = modalBody.querySelector("#allesOpenBtn");
    if (allesOpenBtn) allesOpenBtn.addEventListener("click", () => { state.secties.forEach(s => s.open = true); render_(); });
    const allesDichtBtn = modalBody.querySelector("#allesDichtBtn");
    if (allesDichtBtn) allesDichtBtn.addEventListener("click", () => { state.secties.forEach(s => s.open = false); render_(); });
    modalBody.querySelectorAll(".sec-move-up").forEach(btn => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = +btn.dataset.i;
      if (i === 0) return;
      [state.secties[i - 1], state.secties[i]] = [state.secties[i], state.secties[i - 1]];
      render_();
    }));
    modalBody.querySelectorAll(".sec-move-down").forEach(btn => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = +btn.dataset.i;
      if (i === state.secties.length - 1) return;
      [state.secties[i + 1], state.secties[i]] = [state.secties[i], state.secties[i + 1]];
      render_();
    }));
    if (toontAanwezigen) wireAanwezigenPills(modalBody, state);
    if (modalBody.querySelector("#fLink")) modalBody.querySelector("#fLink").addEventListener("input", (e) => { state.externLink = e.target.value; });
    const fAuteurEl = modalBody.querySelector("#fAuteur");
    if (fAuteurEl && isAdmin(session)) fAuteurEl.addEventListener("input", (e) => { state.auteur = e.target.value; });
    modalBody.querySelector("#fDatum").addEventListener("input", (e) => { state.datum = fmtDateInput(e.target.value); e.target.value = state.datum; markeerVeldGeldigheid(e.target, state.datum, datumIsGeldig); });
    modalBody.querySelector("#fTijd").addEventListener("input", (e) => { state.tijd = fmtTimeInput(e.target.value); e.target.value = state.tijd; markeerVeldGeldigheid(e.target, state.tijd, tijdIsGeldig); });
    const afkomstigEl = modalBody.querySelector("#fAfkomstig");
    if (afkomstigEl) afkomstigEl.addEventListener(isAeOpdracht ? "input" : "change", (e) => { state.afkomstigVan = e.target.value; });
    modalBody.querySelector("#fTitel").addEventListener("input", (e) => { state.titel = e.target.value; });
    modalBody.querySelectorAll(".sec-kop").forEach(inp => inp.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].kop = e.target.value; }));
    modalBody.querySelectorAll(".sec-postcode").forEach(inp => inp.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].postcode = e.target.value; }));
    const quillWrap = modalBody.querySelector(".sec-quill");
    if (quillWrap){
      const qi = +quillWrap.dataset.i;
      const gewired = wireSectieQuillEditor(quillWrap, state.secties[qi].tekst, (html) => { state.secties[qi].tekst = html; });
      if (!gewired){
        quillWrap.style.display = "none";
        const fallback = modalBody.querySelector(".sec-tekst-fallback");
        if (fallback){
          fallback.style.display = "";
          fallback.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].tekst = e.target.value; });
          wireOpmaakToolbars(modalBody, ".sec-tekst-fallback");
        }
      }
    }
    modalBody.querySelectorAll(".sec-fotos-wrap").forEach(wrap => { if (!state.secties[+wrap.dataset.i].fotos) state.secties[+wrap.dataset.i].fotos = []; maakFotoWidget(wrap, state.secties[+wrap.dataset.i].fotos, session); });
    modalBody.querySelectorAll(".loc-remove").forEach(btn => btn.addEventListener("click", (e) => { e.stopPropagation(); state.secties.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addSecBtn").addEventListener("click", () => {
      state.secties.forEach(s => s.open = false);
      state.secties.push({ kop: "", tekst: "", postcode: "", fotos: [], open: true });
      render_();
    });
    modalBody.querySelector("#saveSimpleDoc").addEventListener("click", () => {
      // Bij een Recherche-Opdracht is er geen "opgesteld door": die komt van de PDK/onderzoeksrechter
      // zelf, niet van het lid dat ze hier invoert &mdash; dus geen auteur-veld en geen auteur
      // opslaan. Bij een AE-Opdracht (isAeOpdracht) komt de opdracht wél van "eender wie" (zie
      // Afkomstig van), dus daar slaan we wel op wie ze in het portaal geregistreerd heeft.
      if (!datumIsGeldig(state.datum)){ alert("De datum is niet geldig (DD/MM/JJJJ)."); return; }
      if (!tijdIsGeldig(state.tijd)){ alert("Het tijdstip is niet geldig (UU:MM)."); return; }
      const auteur = (type === "Opdracht" && !isAeOpdracht) ? "" : readAuteur(session);
      const datum = state.datum.trim() || "&ndash;";
      const tijd = state.tijd.trim();
      const titel = state.titel.trim();
      const afkomstigVan = type === "Opdracht" ? state.afkomstigVan : undefined;
      const externLink = toontExternLink ? state.externLink.trim() : undefined;
      const secties = state.secties.map(s => ({ kop: s.kop.trim(), tekst: sectieTekstTrim(s.tekst), postcode: (s.postcode || "").trim(), fotos: s.fotos || [] })).filter(s => s.kop || s.tekst || s.postcode || s.fotos.length);
      if (isEdit){
        const live = vindLeefDoc(dossierId, existingDocId);
        if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        const liveDoc = live.doc;
        liveDoc.auteur = auteur; liveDoc.datum = datum; liveDoc.tijd = tijd;
        liveDoc.titel = titel; liveDoc.secties = secties.length ? secties : [{ kop: "", tekst: "", postcode: "", fotos: [] }];
        liveDoc.aanwezigen = state.aanwezigen;
        delete liveDoc.inhoud;
        if (afkomstigVan !== undefined) liveDoc.afkomstigVan = afkomstigVan;
        if (externLink !== undefined) liveDoc.externLink = externLink;
        logActiviteit(session, `${type} bewerkt`, live.dossierObj.naam);
      } else {
        const liveDossierObj = vindLeefDossier(dossierId);
        if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        const newDoc = { id: "d" + (db.nextDocId++), type, auteur, auteurId: session.id, datum, tijd, titel, secties: secties.length ? secties : [{ kop: "", tekst: "", postcode: "", fotos: [] }], aanwezigen: state.aanwezigen, gezienDoor: [session.id] };
        if (afkomstigVan !== undefined) newDoc.afkomstigVan = afkomstigVan;
        if (externLink !== undefined) newDoc.externLink = externLink;
        liveDossierObj.documenten.push(newDoc);
        logActiviteit(session, `${type} toegevoegd`, liveDossierObj.naam);
      }
      flushPendingVerwijderdeFotoIds();
      DB.save(db);
      closeModal();
      render();
    });
  }

  openModal(`<div id="docFormBody"></div>`, true);
  const modalBody = document.getElementById("docFormBody");
  render_();
}

/* ---------------- document toevoegen: specialisatie-verslag (OBN/CSI/GO) ---------------- */
function openVerslagForm(dossierObj, session, type, existingDoc){
  pendingVerwijderdeFotoIds = [];
  // Zie openSimpleDocForm hierboven: enkel ID's bewaren, bij opslaan altijd live opzoeken.
  const dossierId = dossierObj.id;
  const existingDocId = existingDoc ? existingDoc.id : null;
  const isEdit = !!existingDoc;
  const specialisatie = (type.split("-")[0]) || "OBN";
  const state = isEdit
    ? {
        auteur: existingDoc.auteur,
        locations: existingDoc.locaties.map(l => ({ datum: l.datum, tijd: l.tijd, postcode: l.postcode, tekst: l.tekst, photos: (l.foto_s || []).slice() })),
        aanwezigen: existingDoc.aanwezigen || []
      }
    : {
        auteur: session.naam,
        locations: [ { datum: "", tijd: "", postcode: "", tekst: "", photos: [] } ],
        aanwezigen: []
      };

  function render_(){
    const locsHtml = state.locations.map((l, i) => `
      <div class="locblock" data-i="${i}">
        <div class="row"><div class="hint" style="text-transform:uppercase;font-weight:700">Locatie ${i + 1}</div>
          ${state.locations.length > 1 ? `<span class="loc-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600">Verwijderen</span>` : ""}
        </div>
        <div class="row2">
          <div class="field"><label>Datum</label><input class="mono loc-datum" data-i="${i}" value="${l.datum}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
          <div class="field"><label>Tijdstip</label><input class="mono loc-tijd" data-i="${i}" value="${l.tijd}" placeholder="UU:MM" maxlength="5"></div>
        </div>
        <div class="field"><label>Postcode</label><input class="loc-postcode" data-i="${i}" value="${l.postcode}" placeholder="Bv. 2000"></div>
        <div class="field"><label>Vaststellingen</label>
          <div class="loc-quill" data-i="${i}"></div>
          <textarea class="loc-tekst loc-tekst-fallback" data-i="${i}" rows="3" style="resize:vertical;display:none">${escapeHtml(l.tekst)}</textarea>
        </div>
        <div class="field"><label>Foto's van de ploeg</label>
          <div class="loc-fotos-wrap" data-i="${i}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
        </div>
      </div>
    `).join("");

    modalBody.innerHTML = `
      <div class="modal-head"><h2>${type} ${isEdit ? "bewerken" : "toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
      ${type === "Opdracht" ? "" : auteurFieldHtml(session, state.auteur)}
      <div class="hint" style="margin:10px 0">Locaties &mdash; elk met eigen tijdstip</div>
      <div id="locsWrap">${locsHtml}</div>
      <button class="btn btn-ghost btn-sm" id="addLocBtn" style="margin:8px 0 18px">+ Locatie toevoegen</button>
      ${aanwezigenFieldHtml(state.aanwezigen, dossierObj.eenheid)}
      <button class="btn btn-gold" id="saveDocBtn" style="width:100%;justify-content:center;margin-top:14px">${isEdit ? "Wijzigingen opslaan" : "Opslaan in dossier " + dossierObj.naam}</button>
    `;
    wireEvents();
  }

  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    wireAanwezigenPills(modalBody, state);
    if (isAdmin(session)) modalBody.querySelector("#fAuteur").addEventListener("input", (e) => { state.auteur = e.target.value; });
    modalBody.querySelectorAll(".loc-datum").forEach(inp => inp.addEventListener("input", (e) => {
      const i = +e.target.dataset.i; const caret = e.target.value;
      state.locations[i].datum = fmtDateInput(caret); e.target.value = state.locations[i].datum;
      markeerVeldGeldigheid(e.target, state.locations[i].datum, datumIsGeldig);
    }));
    modalBody.querySelectorAll(".loc-tijd").forEach(inp => inp.addEventListener("input", (e) => {
      const i = +e.target.dataset.i; state.locations[i].tijd = fmtTimeInput(e.target.value); e.target.value = state.locations[i].tijd;
      markeerVeldGeldigheid(e.target, state.locations[i].tijd, tijdIsGeldig);
    }));
    modalBody.querySelectorAll(".loc-postcode").forEach(inp => inp.addEventListener("input", (e) => { state.locations[+e.target.dataset.i].postcode = e.target.value; }));
    // Elke locatie heeft hier haar eigen Quill-editor (in tegenstelling tot de secties-formulieren
    // hierboven staan alle locaties hier altijd tegelijk open, dus geen enkele-sectie-accordion
    // waarbij maar één editor tegelijk hoeft te bestaan).
    modalBody.querySelectorAll(".loc-quill").forEach(wrap => {
      const i = +wrap.dataset.i;
      const fallback = modalBody.querySelector(`.loc-tekst-fallback[data-i="${i}"]`);
      const gewired = wireSectieQuillEditor(wrap, state.locations[i].tekst, (html) => { state.locations[i].tekst = html; });
      if (!gewired && fallback){
        wrap.style.display = "none";
        fallback.style.display = "";
        fallback.addEventListener("input", (e) => { state.locations[+e.target.dataset.i].tekst = e.target.value; });
        maakOpmaakToolbar(fallback);
      }
    });
    modalBody.querySelectorAll(".loc-fotos-wrap").forEach(wrap => { const i = +wrap.dataset.i; if (!state.locations[i].photos) state.locations[i].photos = []; maakFotoWidget(wrap, state.locations[i].photos, session); });
    modalBody.querySelectorAll(".loc-remove").forEach(btn => btn.addEventListener("click", () => { state.locations.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addLocBtn").addEventListener("click", () => { state.locations.push({ datum: "", tijd: "", postcode: "", tekst: "", photos: [] }); render_(); });
    modalBody.querySelector("#saveDocBtn").addEventListener("click", () => {
      const ongeldigeLoc = state.locations.find(l => !datumIsGeldig(l.datum) || !tijdIsGeldig(l.tijd));
      if (ongeldigeLoc){ alert("Een van de locaties heeft een ongeldige datum (DD/MM/JJJJ) of tijdstip (UU:MM)."); return; }
      const auteur = readAuteur(session);
      const first = state.locations[0] || {};
      const locaties = state.locations.map(l => ({ datum: l.datum, tijd: l.tijd, postcode: l.postcode, tekst: sectieTekstTrim(l.tekst), foto_s: l.photos }));
      if (isEdit){
        const live = vindLeefDoc(dossierId, existingDocId);
        if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        const liveDoc = live.doc;
        liveDoc.auteur = auteur;
        liveDoc.datum = first.datum || "&ndash;";
        liveDoc.tijd = first.tijd || "";
        liveDoc.locaties = locaties;
        liveDoc.aanwezigen = state.aanwezigen;
        logActiviteit(session, `${type} bewerkt`, live.dossierObj.naam);
      } else {
        const liveDossierObj = vindLeefDossier(dossierId);
        if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        liveDossierObj.documenten.push({
          id: "d" + (db.nextDocId++),
          type,
          specialisatie,
          auteur,
          auteurId: session.id,
          datum: first.datum || "&ndash;",
          tijd: first.tijd || "",
          locaties,
          aanwezigen: state.aanwezigen,
          gezienDoor: [session.id]
        });
        logActiviteit(session, `${type} toegevoegd`, liveDossierObj.naam);
      }
      flushPendingVerwijderdeFotoIds();
      DB.save(db);
      closeModal();
      render();
    });
  }

  openModal(`<div id="docFormBody"></div>`, true);
  const modalBody = document.getElementById("docFormBody");
  render_();
}

/* ---------------- document toevoegen: CSI/GO-tussenkomst (anders dan OBN: 1 postcode + tijdstippen) ---------------- */
// CSI en GO doen, in tegenstelling tot OBN (dat meerdere locaties observeert), telkens één
// tussenkomst op één postcode, met een reeks tijdstippen. CSI labelt daarbij sporen (rijen,
// zoals bij "Beschikbare resultaten") en kan foto's toevoegen; GO noteert in plaats daarvan wat
// er aangetroffen/in beslag genomen werd. Dat laatste rijenblok is mijn eigen toevoeging op wat
// je vroeg — zeg gerust als dat weg mag of anders moet.
function openTussenkomstForm(dossierObj, session, type, existingDoc){
  pendingVerwijderdeFotoIds = [];
  // Zie openSimpleDocForm hierboven: enkel ID's bewaren, bij opslaan altijd live opzoeken.
  const dossierId = dossierObj.id;
  const existingDocId = existingDoc ? existingDoc.id : null;
  const isEdit = !!existingDoc;
  const rowsInfo = tussenkomstRowsInfo(type);
  const specialisatie = type.split("-")[0];
  const rowsLabel = rowsInfo.label;
  const rowsHint = rowsInfo.hint;
  const defaultTijdstippen = [{ label: "", tijd: "" }];
  const tijLabelPlaceholder = rowsInfo.tijPlaceholder;

  const state = existingDoc ? {
    auteur: existingDoc.auteur,
    datum: existingDoc.datum === "&ndash;" ? "" : existingDoc.datum,
    postcode: existingDoc.postcode || "",
    bevindingen: existingDoc.bevindingen || "",
    tijdstippen: (existingDoc.tijdstippen && existingDoc.tijdstippen.length) ? existingDoc.tijdstippen.map(t => ({ label: t.label || "", tijd: t.tijd || "" })) : defaultTijdstippen.map(t => ({...t})),
    rows: (existingDoc.rows && existingDoc.rows.length) ? existingDoc.rows.map(r => ({ label: r.label || "", waarde: r.waarde || "" })) : [{ label: "", waarde: "" }],
    foto_s: (existingDoc.foto_s || []).slice(),
    aanwezigen: existingDoc.aanwezigen || []
  } : {
    auteur: session.naam,
    datum: "",
    postcode: "",
    bevindingen: "",
    tijdstippen: defaultTijdstippen.map(t => ({...t})),
    rows: [{ label: "", waarde: "" }],
    foto_s: [],
    aanwezigen: []
  };

  function render_(){
    const tijdstippenHtml = state.tijdstippen.map((t, i) => `
      <div class="row2" data-i="${i}" style="align-items:flex-end">
        <div class="field"><label>${i === 0 ? "Moment" : ""}</label><input class="tij-label" data-i="${i}" value="${t.label}" placeholder="${tijLabelPlaceholder}"></div>
        <div style="display:flex;gap:8px;align-items:flex-end">
          <div class="field" style="flex:1"><label>${i === 0 ? "Tijdstip" : ""}</label><input class="mono tij-tijd" data-i="${i}" value="${t.tijd}" placeholder="UU:MM" maxlength="5"></div>
          ${state.tijdstippen.length > 1 ? `<span class="tij-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600;white-space:nowrap;padding-bottom:12px">Verwijderen</span>` : ""}
        </div>
      </div>
    `).join("");
    const rowsHtml = state.rows.map((r, i) => `
      <div class="row2" data-i="${i}" style="align-items:flex-end">
        <div class="field"><label>${i === 0 ? "Label" : ""}</label><input class="row-label" data-i="${i}" value="${r.label}" placeholder="${rowsInfo.placeholderLabel}"></div>
        <div style="display:flex;gap:8px;align-items:flex-end">
          <div class="field" style="flex:1"><label>${i === 0 ? "Omschrijving" : ""}</label><input class="row-waarde" data-i="${i}" value="${r.waarde}" placeholder="${rowsInfo.placeholderWaarde}"></div>
          ${state.rows.length > 1 ? `<span class="row-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600;white-space:nowrap;padding-bottom:12px">Verwijderen</span>` : ""}
        </div>
      </div>
    `).join("");
    const fotosHtml = `
      <div class="field"><label>Foto's van de tussenkomst</label>
        <div id="tkFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
      </div>`;

    modalBody.innerHTML = `
      <div class="modal-head"><h2>${type} ${isEdit ? "bewerken" : "toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
      ${type === "Opdracht" ? "" : auteurFieldHtml(session, state.auteur)}
      <div class="row2">
        <div class="field"><label>Datum</label><input class="mono" id="fDatum" value="${state.datum}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
        <div class="field"><label>Postcode</label><input id="fPostcode" value="${state.postcode}" placeholder="Bv. 2000"></div>
      </div>
      <div class="hint" style="margin:10px 0">Relevante tijdstippen</div>
      <div id="tijWrap">${tijdstippenHtml}</div>
      <button class="btn btn-ghost btn-sm" id="addTijBtn" style="margin:8px 0 18px">+ Tijdstip toevoegen</button>
      <div class="field"><label>Bevindingen (optioneel)</label>
        <div class="quill-fBevindingen"></div>
        <textarea id="fBevindingen" rows="3" style="resize:vertical">${state.bevindingen}</textarea>
      </div>
      <div class="hint" style="margin:10px 0">${rowsHint}</div>
      <div id="rowsWrap">${rowsHtml}</div>
      <button class="btn btn-ghost btn-sm" id="addRowBtn" style="margin:8px 0 18px">+ ${rowsLabel.replace(/s$/, "")} toevoegen</button>
      ${fotosHtml}
      ${aanwezigenFieldHtml(state.aanwezigen, dossierObj.eenheid)}
      <button class="btn btn-gold" id="saveTussenkomst" style="width:100%;justify-content:center;margin-top:10px">${isEdit ? "Wijzigingen opslaan" : "Opslaan in dossier " + dossierObj.naam}</button>
    `;
    wireEvents();
  }

  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    wireAanwezigenPills(modalBody, state);
    if (isAdmin(session)) modalBody.querySelector("#fAuteur").addEventListener("input", (e) => { state.auteur = e.target.value; });
    modalBody.querySelector("#fDatum").addEventListener("input", (e) => { state.datum = fmtDateInput(e.target.value); e.target.value = state.datum; markeerVeldGeldigheid(e.target, state.datum, datumIsGeldig); });
    modalBody.querySelector("#fPostcode").addEventListener("input", (e) => { state.postcode = e.target.value; });
    modalBody.querySelector("#fBevindingen").addEventListener("input", (e) => { state.bevindingen = e.target.value; });
    wireVeldQuillEditor(modalBody, ".quill-fBevindingen", "#fBevindingen");
    modalBody.querySelectorAll(".tij-label").forEach(inp => inp.addEventListener("input", (e) => { state.tijdstippen[+e.target.dataset.i].label = e.target.value; }));
    modalBody.querySelectorAll(".tij-tijd").forEach(inp => inp.addEventListener("input", (e) => { const i = +e.target.dataset.i; state.tijdstippen[i].tijd = fmtTimeInput(e.target.value); e.target.value = state.tijdstippen[i].tijd; markeerVeldGeldigheid(e.target, state.tijdstippen[i].tijd, tijdIsGeldig); }));
    modalBody.querySelectorAll(".tij-remove").forEach(btn => btn.addEventListener("click", () => { state.tijdstippen.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addTijBtn").addEventListener("click", () => { state.tijdstippen.push({ label: "", tijd: "" }); render_(); });
    modalBody.querySelectorAll(".row-label").forEach(inp => inp.addEventListener("input", (e) => { state.rows[+e.target.dataset.i].label = e.target.value; }));
    modalBody.querySelectorAll(".row-waarde").forEach(inp => inp.addEventListener("input", (e) => { state.rows[+e.target.dataset.i].waarde = e.target.value; }));
    modalBody.querySelectorAll(".row-remove").forEach(btn => btn.addEventListener("click", () => { state.rows.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addRowBtn").addEventListener("click", () => { state.rows.push({ label: "", waarde: "" }); render_(); });
    const tkFotosWrap = modalBody.querySelector("#tkFotosWrap");
    if (tkFotosWrap){ if (!state.foto_s) state.foto_s = []; maakFotoWidget(tkFotosWrap, state.foto_s, session); }
    modalBody.querySelector("#saveTussenkomst").addEventListener("click", () => {
      if (!datumIsGeldig(state.datum)){ alert("De datum is niet geldig (DD/MM/JJJJ)."); return; }
      const ongeldigTijdstip = state.tijdstippen.find(t => !tijdIsGeldig(t.tijd));
      if (ongeldigTijdstip){ alert("Een van de tijdstippen is niet geldig (UU:MM)."); return; }
      const auteur = readAuteur(session);
      const datum = state.datum.trim() || "&ndash;";
      const postcode = state.postcode.trim();
      const bevindingen = sectieTekstTrim(state.bevindingen);
      const tijdstippen = state.tijdstippen.map(t => ({ label: t.label.trim(), tijd: t.tijd.trim() })).filter(t => t.label || t.tijd);
      const rows = state.rows.map(r => ({ label: r.label.trim(), waarde: r.waarde.trim() })).filter(r => r.label || r.waarde);
      // Net als bij een OBN-verslag (eerste locatie) wordt het tijdstip in de chronologie
      // overgenomen van het eerste ingevulde tijdstip hier, zodat het ook daar zichtbaar is.
      const eersteTijd = (tijdstippen[0] && tijdstippen[0].tijd) || "";
      if (isEdit){
        const live = vindLeefDoc(dossierId, existingDocId);
        if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        const liveDoc = live.doc;
        liveDoc.auteur = auteur; liveDoc.datum = datum; liveDoc.tijd = eersteTijd; liveDoc.postcode = postcode;
        liveDoc.bevindingen = bevindingen;
        liveDoc.tijdstippen = tijdstippen.length ? tijdstippen : [{ label: "", tijd: "" }];
        liveDoc.rows = rows;
        liveDoc.aanwezigen = state.aanwezigen;
        liveDoc.foto_s = state.foto_s;
        logActiviteit(session, `${type} bewerkt`, live.dossierObj.naam);
      } else {
        const liveDossierObj = vindLeefDossier(dossierId);
        if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        const newDoc = {
          id: "d" + (db.nextDocId++), type, specialisatie, auteur, auteurId: session.id, datum, tijd: eersteTijd,
          postcode, bevindingen,
          tijdstippen: tijdstippen.length ? tijdstippen : [{ label: "", tijd: "" }],
          rows,
          aanwezigen: state.aanwezigen,
          gezienDoor: [session.id],
          foto_s: state.foto_s
        };
        liveDossierObj.documenten.push(newDoc);
        logActiviteit(session, `${type} toegevoegd`, liveDossierObj.naam);
      }
      flushPendingVerwijderdeFotoIds();
      DB.save(db);
      closeModal();
      render();
    });
  }

  openModal(`<div id="docFormBody"></div>`, true);
  const modalBody = document.getElementById("docFormBody");
  render_();
}

/* ---------------- document toevoegen: verhoor-verslag ---------------- */
// Zelfde sectie-opbouw als een Algemeen verslag (kop + tekst + foto's per sectie, bv. voor de
// losse vragen/vaststellingen tijdens het verhoor), met daarbovenop de vaste verhoor-gegevens:
// wie ondervraagd werd, in welke hoedanigheid, of de cautie/rechten werden voorgelezen (en
// wanneer) en of er bijstand van een advocaat was.
function openVerhoorForm(dossierObj, session, type, existingDoc){
  pendingVerwijderdeFotoIds = [];
  // Zie openSimpleDocForm hierboven: enkel ID's bewaren, bij opslaan altijd live opzoeken.
  const dossierId = dossierObj.id;
  const existingDocId = existingDoc ? existingDoc.id : null;
  const isEdit = !!existingDoc;
  const bestaandeSecties = existingDoc && existingDoc.secties && existingDoc.secties.length
    ? existingDoc.secties.map(s => ({ kop: s.kop || "", tekst: s.tekst || "", fotos: (s.fotos || []).slice() }))
    : [{ kop: "", tekst: "", fotos: [] }];
  const state = {
    auteur: (existingDoc && existingDoc.auteur) || session.naam,
    datum: (existingDoc && existingDoc.datum) || "",
    tijd: (existingDoc && existingDoc.tijd) || "",
    eindTijd: (existingDoc && existingDoc.eindTijd) || "",
    ondervraagde: (existingDoc && existingDoc.ondervraagde) || "",
    hoedanigheid: (existingDoc && existingDoc.hoedanigheid) || "Verdachte",
    cautie: !!(existingDoc && existingDoc.cautie),
    cautieTijd: (existingDoc && existingDoc.cautieTijd) || "",
    advocaat: !!(existingDoc && existingDoc.advocaat),
    advocaatNaam: (existingDoc && existingDoc.advocaatNaam) || "",
    titel: (existingDoc && existingDoc.titel) || "",
    secties: bestaandeSecties,
    aanwezigen: (existingDoc && existingDoc.aanwezigen) || []
  };

  function render_(){
    const sectiesHtml = state.secties.map((s, i) => `
      <div class="locblock" data-i="${i}">
        <div class="row"><div class="hint" style="text-transform:uppercase;font-weight:700">Sectie ${i + 1}</div>
          ${state.secties.length > 1 ? `<span class="loc-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600">Verwijderen</span>` : ""}
        </div>
        <div class="field"><label>Kop (optioneel)</label><input class="sec-kop" data-i="${i}" value="${s.kop}"></div>
        <div class="field"><label>Tekst</label>
          <div class="sec-quill" data-i="${i}"></div>
          <textarea class="sec-tekst sec-tekst-fallback" data-i="${i}" rows="4" style="resize:vertical;display:none">${escapeHtml(s.tekst)}</textarea>
        </div>
        <div class="field"><label>Foto's (optioneel)</label>
          <div class="sec-fotos-wrap" data-i="${i}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
        </div>
      </div>
    `).join("");

    modalBody.innerHTML = `
      <div class="modal-head"><h2>Verhoor-verslag ${isEdit ? "bewerken" : "toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
      ${auteurFieldHtml(session, state.auteur)}
      <div class="row2">
        <div class="field"><label>Datum</label><input class="mono" id="fDatum" value="${state.datum}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
        <div class="field"><label>Start-uur</label><input class="mono" id="fTijd" value="${state.tijd}" placeholder="UU:MM" maxlength="5"></div>
      </div>
      <div class="row2">
        <div class="field"><label>Ondervraagde</label><input id="fOndervraagde" value="${state.ondervraagde}" placeholder="Naam van de ondervraagde"></div>
        <div class="field"><label>Hoedanigheid</label>
          <select id="fHoedanigheid">
            ${["Verdachte", "Getuige", "Slachtoffer", "Andere"].map(h => `<option value="${h}" ${state.hoedanigheid === h ? "selected" : ""}>${h}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="field"><label>Eind-uur (optioneel)</label><input class="mono" id="fEindTijd" value="${state.eindTijd}" placeholder="UU:MM" maxlength="5"></div>
      <div class="row2">
        <div class="field">
          <label style="font-size:13px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fCautie" ${state.cautie ? "checked" : ""}> Rechten ontvangen</label>
          <div class="hint" id="toonRechtenBtn" style="cursor:pointer;text-decoration:underline;margin-top:4px">Bekijk standaardtekst</div>
        </div>
        <div class="field">
          <label style="font-size:13px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fAdvocaat" ${state.advocaat ? "checked" : ""}> Bijstand advocaat</label>
        </div>
      </div>
      ${(state.cautie || state.advocaat) ? `<div class="row2">
        <div>${state.cautie ? `<div class="field"><label>Tijdstip rechten ontvangen</label><input class="mono" id="fCautieTijd" value="${state.cautieTijd}" placeholder="UU:MM" maxlength="5"></div>` : ""}</div>
        <div>${state.advocaat ? `<div class="field"><label>Naam advocaat</label><input id="fAdvocaatNaam" value="${state.advocaatNaam}"></div>` : ""}</div>
      </div>` : ""}
      <div class="field"><label>Titel / korte omschrijving</label><input id="fTitel" value="${escapeHtml(state.titel)}" placeholder="Verschijnt zo in de tijdlijn"></div>
      <div class="hint" style="margin:10px 0">Verklaring &mdash; eventueel opgedeeld in secties (bv. per vraag of per onderwerp)</div>
      <div id="sectiesWrap">${sectiesHtml}</div>
      <button class="btn btn-ghost btn-sm" id="addSecBtn" style="margin:8px 0 18px">+ Sectie toevoegen</button>
      ${aanwezigenFieldHtml(state.aanwezigen, dossierObj.eenheid)}
      <button class="btn btn-gold" id="saveVerhoor" style="width:100%;justify-content:center;margin-top:14px">${isEdit ? "Wijzigingen opslaan" : "Opslaan in dossier " + dossierObj.naam}</button>
    `;
    wireEvents();
  }

  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    wireAanwezigenPills(modalBody, state);
    const fAuteurEl = modalBody.querySelector("#fAuteur");
    if (fAuteurEl && isAdmin(session)) fAuteurEl.addEventListener("input", (e) => { state.auteur = e.target.value; });
    modalBody.querySelector("#fDatum").addEventListener("input", (e) => { state.datum = fmtDateInput(e.target.value); e.target.value = state.datum; markeerVeldGeldigheid(e.target, state.datum, datumIsGeldig); });
    modalBody.querySelector("#fTijd").addEventListener("input", (e) => { state.tijd = fmtTimeInput(e.target.value); e.target.value = state.tijd; markeerVeldGeldigheid(e.target, state.tijd, tijdIsGeldig); });
    modalBody.querySelector("#fEindTijd").addEventListener("input", (e) => { state.eindTijd = fmtTimeInput(e.target.value); e.target.value = state.eindTijd; markeerVeldGeldigheid(e.target, state.eindTijd, tijdIsGeldig); });
    modalBody.querySelector("#fOndervraagde").addEventListener("input", (e) => { state.ondervraagde = e.target.value; });
    modalBody.querySelector("#fHoedanigheid").addEventListener("change", (e) => { state.hoedanigheid = e.target.value; });
    modalBody.querySelector("#fCautie").addEventListener("change", (e) => { state.cautie = e.target.checked; render_(); });
    modalBody.querySelector("#toonRechtenBtn").addEventListener("click", () => openInfoPopup("Rechten bij verhoor", RECHTEN_STANDAARDTEKST));
    const cautieTijdEl = modalBody.querySelector("#fCautieTijd");
    if (cautieTijdEl) cautieTijdEl.addEventListener("input", (e) => { state.cautieTijd = fmtTimeInput(e.target.value); e.target.value = state.cautieTijd; markeerVeldGeldigheid(e.target, state.cautieTijd, tijdIsGeldig); });
    modalBody.querySelector("#fAdvocaat").addEventListener("change", (e) => { state.advocaat = e.target.checked; render_(); });
    const advocaatNaamEl = modalBody.querySelector("#fAdvocaatNaam");
    if (advocaatNaamEl) advocaatNaamEl.addEventListener("input", (e) => { state.advocaatNaam = e.target.value; });
    modalBody.querySelector("#fTitel").addEventListener("input", (e) => { state.titel = e.target.value; });
    modalBody.querySelectorAll(".sec-kop").forEach(inp => inp.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].kop = e.target.value; }));
    // Alle secties staan hier altijd tegelijk open (geen accordion zoals bij de andere
    // secties-formulieren), dus elke sectie krijgt hier gewoon haar eigen Quill-editor.
    modalBody.querySelectorAll(".sec-quill").forEach(wrap => {
      const i = +wrap.dataset.i;
      const fallback = modalBody.querySelector(`.sec-tekst-fallback[data-i="${i}"]`);
      const gewired = wireSectieQuillEditor(wrap, state.secties[i].tekst, (html) => { state.secties[i].tekst = html; });
      if (!gewired && fallback){
        wrap.style.display = "none";
        fallback.style.display = "";
        fallback.addEventListener("input", (e) => { state.secties[+e.target.dataset.i].tekst = e.target.value; });
        maakOpmaakToolbar(fallback);
      }
    });
    modalBody.querySelectorAll(".sec-fotos-wrap").forEach(wrap => { const i = +wrap.dataset.i; if (!state.secties[i].fotos) state.secties[i].fotos = []; maakFotoWidget(wrap, state.secties[i].fotos, session); });
    modalBody.querySelectorAll(".loc-remove").forEach(btn => btn.addEventListener("click", () => { state.secties.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addSecBtn").addEventListener("click", () => { state.secties.push({ kop: "", tekst: "", fotos: [] }); render_(); });
    modalBody.querySelector("#saveVerhoor").addEventListener("click", () => {
      if (!datumIsGeldig(state.datum)){ alert("De datum is niet geldig (DD/MM/JJJJ)."); return; }
      if (!tijdIsGeldig(state.tijd)){ alert("Het tijdstip is niet geldig (UU:MM)."); return; }
      if (!tijdIsGeldig(state.eindTijd)){ alert("Het eindtijdstip is niet geldig (UU:MM)."); return; }
      if (state.cautie && !tijdIsGeldig(state.cautieTijd)){ alert("Het tijdstip van de cautie is niet geldig (UU:MM)."); return; }
      const auteur = readAuteur(session);
      const datum = state.datum.trim() || "&ndash;";
      const tijd = state.tijd.trim();
      const eindTijd = state.eindTijd.trim();
      const ondervraagde = state.ondervraagde.trim();
      const titel = state.titel.trim() || (ondervraagde ? `Verhoor &ndash; ${ondervraagde}` : "Verhoor-verslag");
      const cautieTijd = state.cautie ? state.cautieTijd.trim() : "";
      const advocaatNaam = state.advocaat ? state.advocaatNaam.trim() : "";
      const secties = state.secties.map(s => ({ kop: s.kop.trim(), tekst: sectieTekstTrim(s.tekst), fotos: s.fotos || [] })).filter(s => s.kop || s.tekst || s.fotos.length);
      const payload = {
        auteur, datum, tijd, eindTijd, ondervraagde, hoedanigheid: state.hoedanigheid,
        cautie: state.cautie, cautieTijd, advocaat: state.advocaat, advocaatNaam, titel,
        secties: secties.length ? secties : [{ kop: "", tekst: "", fotos: [] }],
        aanwezigen: state.aanwezigen
      };
      if (isEdit){
        const live = vindLeefDoc(dossierId, existingDocId);
        if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        Object.assign(live.doc, payload);
        logActiviteit(session, "Verhoor-verslag bewerkt", live.dossierObj.naam);
      } else {
        const liveDossierObj = vindLeefDossier(dossierId);
        if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        liveDossierObj.documenten.push({ id: "d" + (db.nextDocId++), type: "Verhoor-verslag", ...payload, auteurId: session.id, gezienDoor: [session.id] });
        logActiviteit(session, "Verhoor-verslag toegevoegd", liveDossierObj.naam);
      }
      flushPendingVerwijderdeFotoIds();
      DB.save(db);
      closeModal();
      render();
    });
  }

  openModal(`<div id="docFormBody"></div>`, true);
  const modalBody = document.getElementById("docFormBody");
  render_();
}

/* ---------------- document toevoegen: beschikbare resultaten (interne spreadsheet/aanvullingen) ---------------- */
function openResultatenForm(dossierObj, session, type, existingDoc){
  pendingVerwijderdeFotoIds = [];
  // Zie openSimpleDocForm hierboven: enkel ID's bewaren, bij opslaan altijd live opzoeken.
  const dossierId = dossierObj.id;
  const existingDocId = existingDoc ? existingDoc.id : null;
  const isEdit = !!existingDoc;
  const isTap = type === "TAP-dossier";
  const isBijstand = type === "Bijstandsaanvraag";
  // Bij een nieuwe lopende TAP / bijstandsaanvraag alvast de vaste, relevante gegevens als rijen
  // voorstellen; bij "Beschikbare resultaten" blijft het gewoon één lege rij, net als voorheen.
  const defaultRows = isTap
    ? [{ label: "Onderzoeksrechter", waarde: "" }, { label: "Nummer onder afluistering", waarde: "" }, { label: "Looptijd machtiging", waarde: "" }]
    : isBijstand
    ? [
        { label: "Datum tussenkomst", waarde: "" },
        { label: "Tijdstip briefing", waarde: "" },
        { label: "Postcode tussenkomst", waarde: "" },
        { label: "Aantal verdachten", waarde: "" }
      ]
    : [{ label: "", waarde: "" }];
  // Nieuwe bijstandsaanvraag: "Informatie verdachten" krijgt een klein sjabloon mee, zodat de
  // admin enkel na elk label moet aanvullen in plaats van de structuur zelf te moeten verzinnen.
  const verdachtenTemplate = "Identiteit: \nAntecedenten: \nMogelijk gewapend: \nBijzondere risico's: ";
  // Per rij-label een passend placeholder-voorbeeld tonen (datum/tijd/postcode/cijfer), zodat
  // meteen duidelijk is in welk formaat de waarde verwacht wordt.
  const bijstandWaardePlaceholder = (label) => {
    if (label === "Datum tussenkomst") return "DD/MM/JJJJ";
    if (label === "Tijdstip briefing") return "UU:MM";
    if (label === "Postcode tussenkomst") return "Bv. 9000";
    return "";
  };
  const state = {
    auteur: (existingDoc && existingDoc.auteur) || session.naam,
    datum: (existingDoc && existingDoc.datum) || "",
    tijd: (existingDoc && existingDoc.tijd) || "",
    titel: (existingDoc && existingDoc.titel) || "",
    inhoud: (existingDoc && existingDoc.inhoud) || "",
    reden: (existingDoc && existingDoc.reden) || "",
    verdachtenInfo: (existingDoc && existingDoc.verdachtenInfo) || (isBijstand && !isEdit ? verdachtenTemplate : ""),
    verdachtenFotos: (existingDoc && existingDoc.verdachtenFotos || []).slice(),
    pand: (existingDoc && existingDoc.pand) || "",
    pandFotos: (existingDoc && existingDoc.pandFotos || []).slice(),
    dossierbeheerders: (existingDoc && existingDoc.dossierbeheerders) || "",
    externLink: (existingDoc && existingDoc.externLink) || "",
    foto_s: (existingDoc && existingDoc.foto_s || []).slice(),
    rows: (existingDoc && existingDoc.rows && existingDoc.rows.length && existingDoc.rows.map(r => ({ label: r.label, waarde: r.waarde }))) || defaultRows,
    aanwezigen: (existingDoc && existingDoc.aanwezigen) || []
  };

  function render_(){
    const rowsHtml = state.rows.map((r, i) => `
      <div class="row2" data-i="${i}" style="align-items:flex-end">
        <div class="field"><label>${i === 0 ? "Label" : ""}</label><input class="row-label" data-i="${i}" value="${r.label}"></div>
        <div style="display:flex;gap:8px;align-items:flex-end">
          <div class="field" style="flex:1"><label>${i === 0 ? "Waarde" : ""}</label><input class="row-waarde" data-i="${i}" value="${r.waarde}" placeholder="${isBijstand ? bijstandWaardePlaceholder(r.label) : ""}"></div>
          ${state.rows.length > 1 ? `<span class="row-remove" data-i="${i}" style="color:var(--red);font-size:12px;cursor:pointer;font-weight:600;white-space:nowrap;padding-bottom:12px">Verwijderen</span>` : ""}
        </div>
      </div>
    `).join("");

    modalBody.innerHTML = `
      <div class="modal-head"><h2>${type} ${isEdit ? "bewerken" : "toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
      ${type === "Opdracht" ? "" : auteurFieldHtml(session, state.auteur)}
      <div class="row2">
        <div class="field"><label>Datum</label><input class="mono" id="fDatum" value="${state.datum}" placeholder="DD/MM/JJJJ" maxlength="10"></div>
        <div class="field"><label>Tijdstip</label><input class="mono" id="fTijd" value="${state.tijd}" placeholder="UU:MM" maxlength="5"></div>
      </div>
      <div class="field"><label>Titel / korte omschrijving</label><input id="fTitel" value="${escapeHtml(state.titel)}"></div>
      ${isBijstand ? "" : `<div class="field"><label>Inhoud / duiding</label>
        <div class="quill-fInhoud"></div>
        <textarea id="fInhoud" rows="3" style="resize:vertical" placeholder="Korte duiding bij de resultaten">${escapeHtml(state.inhoud)}</textarea>
      </div>`}
      <div class="hint" style="margin:10px 0">${isBijstand ? "Gegevens voor de eenheid &mdash; label / waarde per rij, zodat ze zich kunnen voorbereiden" : "Resultatentabel &mdash; label / waarde per rij (vervangt de externe spreadsheet)"}</div>
      <div id="rowsWrap">${rowsHtml}</div>
      <button class="btn btn-ghost btn-sm" id="addRowBtn" style="margin:8px 0 18px">+ Rij toevoegen</button>
      ${isBijstand ? `
        <div class="field"><label>Reden / context &amp; omschrijving opdracht</label>
          <div class="quill-fReden"></div>
          <textarea id="fReden" rows="4" style="resize:vertical" placeholder="Waarom is bijstand nodig, en wat wordt precies van de eenheid verwacht">${escapeHtml(state.reden)}</textarea>
        </div>
        <div class="field"><label>Informatie verdachten</label>
          <div class="quill-fVerdachten"></div>
          <textarea id="fVerdachten" rows="5" style="resize:vertical">${state.verdachtenInfo}</textarea>
        </div>
        <div class="field"><label>Foto's bij informatie verdachten (optioneel)</label>
          <div id="verdachtenFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
        </div>
        <div class="field"><label>Beschrijving van het pand</label>
          <div class="quill-fPand"></div>
          <textarea id="fPand" rows="3" style="resize:vertical" placeholder="Indeling, toegangen, mogelijke vluchtwegen, ...">${state.pand}</textarea>
        </div>
        <div class="field"><label>Foto's bij beschrijving van het pand (optioneel)</label>
          <div id="pandFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
        </div>
        <div class="field"><label>Dossierbeheerder(s)</label><input id="fDossierbeheerders" value="${state.dossierbeheerders}"></div>
      ` : ""}
      <div class="field"><label>Foto's (optioneel)</label>
        <div id="resultatenFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
      </div>
      <div class="field"><label>Externe link (optioneel)</label><input id="fLink" value="${state.externLink}" placeholder="https://docs.google.com/..."></div>
      <button class="btn btn-gold" id="saveResultatenBtn" style="width:100%;justify-content:center;margin-top:14px">${isEdit ? "Wijzigingen opslaan" : "Opslaan in dossier " + dossierObj.naam}</button>
    `;
    wireEvents();
  }

  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    modalBody.querySelector("#fDatum").addEventListener("input", (e) => { e.target.value = fmtDateInput(e.target.value); state.datum = e.target.value; markeerVeldGeldigheid(e.target, state.datum, datumIsGeldig); });
    modalBody.querySelector("#fTijd").addEventListener("input", (e) => { e.target.value = fmtTimeInput(e.target.value); state.tijd = e.target.value; markeerVeldGeldigheid(e.target, state.tijd, tijdIsGeldig); });
    if (isAdmin(session)) modalBody.querySelector("#fAuteur").addEventListener("input", (e) => { state.auteur = e.target.value; });
    if (modalBody.querySelector("#fTitel")) modalBody.querySelector("#fTitel").addEventListener("input", (e) => { state.titel = e.target.value; });
    if (modalBody.querySelector("#fInhoud")){ modalBody.querySelector("#fInhoud").addEventListener("input", (e) => { state.inhoud = e.target.value; }); wireVeldQuillEditor(modalBody, ".quill-fInhoud", "#fInhoud"); }
    if (modalBody.querySelector("#fReden")){ modalBody.querySelector("#fReden").addEventListener("input", (e) => { state.reden = e.target.value; }); wireVeldQuillEditor(modalBody, ".quill-fReden", "#fReden"); }
    if (modalBody.querySelector("#fVerdachten")){ modalBody.querySelector("#fVerdachten").addEventListener("input", (e) => { state.verdachtenInfo = e.target.value; }); wireVeldQuillEditor(modalBody, ".quill-fVerdachten", "#fVerdachten"); }
    if (modalBody.querySelector("#fPand")){ modalBody.querySelector("#fPand").addEventListener("input", (e) => { state.pand = e.target.value; }); wireVeldQuillEditor(modalBody, ".quill-fPand", "#fPand"); }
    if (modalBody.querySelector("#fDossierbeheerders")) modalBody.querySelector("#fDossierbeheerders").addEventListener("input", (e) => { state.dossierbeheerders = e.target.value; });
    if (modalBody.querySelector("#fLink")) modalBody.querySelector("#fLink").addEventListener("input", (e) => { state.externLink = e.target.value; });
    modalBody.querySelectorAll(".row-label").forEach(inp => inp.addEventListener("input", (e) => { state.rows[+e.target.dataset.i].label = e.target.value; }));
    modalBody.querySelectorAll(".row-waarde").forEach(inp => inp.addEventListener("input", (e) => {
      const i = +e.target.dataset.i;
      if (isBijstand && state.rows[i].label === "Datum tussenkomst"){ e.target.value = fmtDateInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, datumIsGeldig); }
      if (isBijstand && state.rows[i].label === "Tijdstip briefing"){ e.target.value = fmtTimeInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, tijdIsGeldig); }
      state.rows[i].waarde = e.target.value;
    }));
    modalBody.querySelectorAll(".row-remove").forEach(btn => btn.addEventListener("click", () => { state.rows.splice(+btn.dataset.i, 1); render_(); }));
    modalBody.querySelector("#addRowBtn").addEventListener("click", () => { state.rows.push({ label: "", waarde: "" }); render_(); });
    if (modalBody.querySelector("#verdachtenFotosWrap")){ if (!state.verdachtenFotos) state.verdachtenFotos = []; maakFotoWidget(modalBody.querySelector("#verdachtenFotosWrap"), state.verdachtenFotos, session); }
    if (modalBody.querySelector("#pandFotosWrap")){ if (!state.pandFotos) state.pandFotos = []; maakFotoWidget(modalBody.querySelector("#pandFotosWrap"), state.pandFotos, session); }
    if (!state.foto_s) state.foto_s = [];
    maakFotoWidget(modalBody.querySelector("#resultatenFotosWrap"), state.foto_s, session);
    modalBody.querySelector("#saveResultatenBtn").addEventListener("click", () => {
      const datumWaarde = modalBody.querySelector("#fDatum").value;
      const tijdWaarde = modalBody.querySelector("#fTijd").value;
      if (!datumIsGeldig(datumWaarde)){ alert("De datum is niet geldig (DD/MM/JJJJ)."); return; }
      if (!tijdIsGeldig(tijdWaarde)){ alert("Het tijdstip is niet geldig (UU:MM)."); return; }
      if (isBijstand){
        const ongeldigeRij = state.rows.find(r =>
          (r.label === "Datum tussenkomst" && !datumIsGeldig(r.waarde)) ||
          (r.label === "Tijdstip briefing" && !tijdIsGeldig(r.waarde))
        );
        if (ongeldigeRij){ alert("\"" + ongeldigeRij.label + "\" is niet geldig."); return; }
      }
      const auteur = readAuteur(session);
      const datum = datumWaarde.trim() || "&ndash;";
      const tijd = tijdWaarde.trim();
      const titel = modalBody.querySelector("#fTitel").value.trim();
      const inhoud = isBijstand ? "" : sectieTekstTrim(modalBody.querySelector("#fInhoud").value);
      const externLink = modalBody.querySelector("#fLink").value.trim();
      const rows = state.rows.map(r => ({ label: r.label.trim(), waarde: r.waarde.trim() })).filter(r => r.label || r.waarde);
      const bijstandExtra = isBijstand ? {
        reden: sectieTekstTrim(modalBody.querySelector("#fReden").value),
        verdachtenInfo: sectieTekstTrim(modalBody.querySelector("#fVerdachten").value),
        verdachtenFotos: state.verdachtenFotos || [],
        pand: sectieTekstTrim(modalBody.querySelector("#fPand").value),
        pandFotos: state.pandFotos || [],
        dossierbeheerders: modalBody.querySelector("#fDossierbeheerders").value.trim()
      } : {};
      if (isEdit){
        const live = vindLeefDoc(dossierId, existingDocId);
        if (!live){ alert("Dit document bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        const liveDoc = live.doc;
        liveDoc.auteur = auteur; liveDoc.datum = datum; liveDoc.tijd = tijd;
        Object.assign(liveDoc, bijstandExtra);
        liveDoc.titel = titel; liveDoc.inhoud = inhoud; liveDoc.externLink = externLink;
        liveDoc.rows = rows;
        liveDoc.foto_s = state.foto_s || [];
        liveDoc.aanwezigen = state.aanwezigen;
        logActiviteit(session, `${type} bewerkt`, live.dossierObj.naam);
      } else {
        const liveDossierObj = vindLeefDossier(dossierId);
        if (!liveDossierObj){ alert("Dit dossier bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
        liveDossierObj.documenten.push({
          id: "d" + (db.nextDocId++),
          type,
          auteur, auteurId: session.id, datum, tijd, titel, inhoud, externLink, rows,
          foto_s: state.foto_s || [],
          ...bijstandExtra,
          aanwezigen: state.aanwezigen,
          aanvullingen: [],
          gezienDoor: [session.id]
        });
        logActiviteit(session, `${type} toegevoegd`, liveDossierObj.naam);
      }
      flushPendingVerwijderdeFotoIds();
      DB.save(db);
      closeModal();
      render();
    });
  }

  openModal(`<div id="docFormBody"></div>`, true);
  const modalBody = document.getElementById("docFormBody");
  render_();
}

function openAanvullingForm(doc, dossierObj, session, existingAanvulling){
  pendingVerwijderdeFotoIds = [];
  const dossierId = dossierObj.id, docId = doc.id, aanvullingId = existingAanvulling && existingAanvulling.id;
  const isEdit = !!existingAanvulling;
  const state = {
    datum: (existingAanvulling && existingAanvulling.datum) || "",
    tijd: (existingAanvulling && existingAanvulling.tijd) || "",
    tekst: (existingAanvulling && existingAanvulling.tekst) || "",
    foto_s: (existingAanvulling && existingAanvulling.foto_s || []).slice()
  };
  function render_(){
    modalBody.innerHTML = `
      <div class="modal-head"><h2>Aanvulling ${isEdit ? "bewerken" : "toevoegen"}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="row2">
        <div class="field"><label>Datum</label><input class="mono" id="fADatum" placeholder="DD/MM/JJJJ" maxlength="10"></div>
        <div class="field"><label>Tijdstip</label><input class="mono" id="fATijd" placeholder="UU:MM" maxlength="5"></div>
      </div>
      <div class="field"><label>Aanvullende informatie</label>
        <div class="quill-fATekst"></div>
        <textarea id="fATekst" rows="4" style="resize:vertical"></textarea>
      </div>
      <div class="field"><label>Foto's (optioneel)</label>
        <div id="aanvFotosWrap" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"></div>
      </div>
      <button class="btn btn-gold" id="saveAanvulling" style="width:100%;justify-content:center;margin-top:10px">${isEdit ? "Wijzigingen opslaan" : "Toevoegen"}</button>
    `;
    wireEvents();
  }
  function wireEvents(){
    modalBody.querySelector("#mClose").addEventListener("click", closeModal);
    const fADatum = modalBody.querySelector("#fADatum"), fATijd = modalBody.querySelector("#fATijd"), fATekst = modalBody.querySelector("#fATekst");
    fADatum.value = state.datum || ""; fATijd.value = state.tijd || ""; fATekst.value = state.tekst || "";
    fADatum.addEventListener("input", (e) => { e.target.value = fmtDateInput(e.target.value); state.datum = e.target.value; markeerVeldGeldigheid(e.target, state.datum, datumIsGeldig); });
    fATijd.addEventListener("input", (e) => { e.target.value = fmtTimeInput(e.target.value); state.tijd = e.target.value; markeerVeldGeldigheid(e.target, state.tijd, tijdIsGeldig); });
    fATekst.addEventListener("input", (e) => { state.tekst = e.target.value; });
    wireVeldQuillEditor(modalBody, ".quill-fATekst", "#fATekst");
    if (!state.foto_s) state.foto_s = [];
    maakFotoWidget(modalBody.querySelector("#aanvFotosWrap"), state.foto_s, session);
    modalBody.querySelector("#saveAanvulling").addEventListener("click", () => {
    const datumWaarde = modalBody.querySelector("#fADatum").value || "";
    const tijdWaarde = modalBody.querySelector("#fATijd").value || "";
    if (!datumIsGeldig(datumWaarde)){ alert("De datum is niet geldig (DD/MM/JJJJ)."); return; }
    if (!tijdIsGeldig(tijdWaarde)){ alert("Het tijdstip is niet geldig (UU:MM)."); return; }
    const datum = datumWaarde.trim() || "&ndash;";
    const tijd = tijdWaarde.trim();
    const tekst = sectieTekstTrim(modalBody.querySelector("#fATekst").value);
    if (!tekst){ alert("Vul een tekst in."); return; }
    // Het document (en het dossier erboven) hier opnieuw opzoeken aan de hand van hun ID, in
    // plaats van de "doc"/"dossierObj" te gebruiken die bij het openen van dit formulier werden
    // meegegeven: als er ondertussen (terwijl dit formulier openstond) een nieuwe Firestore-
    // synchronisatie is binnengekomen &mdash; bv. doordat een collega iets anders heeft opgeslagen,
    // of je eigen vorige opslag elders met wat vertraging terugkomt &mdash; is de volledige "db"
    // intussen vervangen en zijn die meegegeven objecten losstaande, verouderde kopieën geworden.
    // Rechtstreeks daarop verder bouwen zou deze aanvulling stil verliezen in plaats van opslaan.
    const live = vindLeefDoc(dossierId, docId);
    if (!live){
      alert("Dit document bestaat niet meer (mogelijk ondertussen verwijderd). Je aanvulling kon niet opgeslagen worden.");
      closeModal(); render();
      return;
    }
    const liveDoc = live.doc, liveDossier = live.dossierObj;
    if (!liveDoc.aanvullingen) liveDoc.aanvullingen = [];
    if (isEdit){
      const liveAanvulling = liveDoc.aanvullingen.find(a => a.id === aanvullingId);
      if (!liveAanvulling){
        alert("Deze aanvulling bestaat niet meer (mogelijk ondertussen verwijderd). Je wijziging kon niet opgeslagen worden.");
        closeModal();
        openDocDetail(liveDoc, liveDossier, session);
        return;
      }
      liveAanvulling.datum = datum; liveAanvulling.tijd = tijd;
      liveAanvulling.tekst = tekst; liveAanvulling.foto_s = state.foto_s;
      logActiviteit(session, "Aanvulling bewerkt", liveDossier.naam);
    } else {
      liveDoc.aanvullingen.push({ id: genereerAanvullingId(), datum, tijd, tekst, auteur: session.naam, auteurId: session.id, foto_s: state.foto_s });
      // Een nieuwe aanvulling maakt het document opnieuw "ongelezen" voor iedereen behalve wie ze nu
      // net toevoegde, zodat anderen zien dat er iets is bijgekomen.
      liveDoc.gezienDoor = [session.id];
      logActiviteit(session, `Aanvulling toegevoegd bij ${liveDoc.type}`, liveDossier.naam);
    }
    flushPendingVerwijderdeFotoIds();
    DB.save(db);
    closeModal();
    openDocDetail(liveDoc, liveDossier, session);
    });
  }
  openModal(`<div id="docFormBody"></div>`);
  const modalBody = document.getElementById("docFormBody");
  render_();
}

/* ============================================================
   BEHEER (enkel leiding)
   ============================================================ */
function renderBeheer(session){
  const wrap = el(`<div>
    <div class="section-title">Beheer</div>
    <div style="display:flex;gap:6px;border-bottom:1px solid var(--border);margin-bottom:24px" id="beheerTabs"></div>
    <div id="beheerContent"></div>
  </div>`);
  if (!view.beheerTab) view.beheerTab = "leden";
  // Toegangscodes zijn enkel zichtbaar voor admin; andere (leidinggevende) leden krijgen dit tabblad niet te zien.
  const tabs = [
    { key: "leden", label: "Ledenbeheer" },
    { key: "statistieken", label: "Statistieken" },
    // Toegangscodes en het activiteitenlog zijn enkel zichtbaar voor admin; andere (leidinggevende)
    // leden krijgen deze tabbladen niet te zien.
    ...(isAdmin(session) ? [
      { key: "codes", label: "Toegangscodes" },
      { key: "activiteitenlog", label: "Activiteitenlog" },
      { key: "opslag", label: "Opslag" }
    ] : [])
  ];
  if ((view.beheerTab === "codes" || view.beheerTab === "activiteitenlog" || view.beheerTab === "opslag") && !isAdmin(session)) view.beheerTab = "leden";
  const bar = wrap.querySelector("#beheerTabs");
  tabs.forEach(t => {
    const b = el(`<button class="navlink" style="padding:10px 14px;${view.beheerTab === t.key ? "color:var(--text);border-bottom:2px solid var(--gold)" : ""}">${t.label}</button>`);
    b.addEventListener("click", () => { view.beheerTab = t.key; render(); });
    bar.appendChild(b);
  });
  const content = wrap.querySelector("#beheerContent");
  content.appendChild(
    view.beheerTab === "leden" ? beheerLeden(session)
    : view.beheerTab === "statistieken" ? beheerStatistieken(session)
    : view.beheerTab === "activiteitenlog" ? beheerActiviteitenlog(session)
    : view.beheerTab === "opslag" ? beheerOpslag(session)
    : beheerCodes(session)
  );
  return wrap;
}

// Activiteitenlog (enkel admin): de laatste mutaties doorheen de hele applicatie, nieuwste eerst,
// zodat de verantwoordelijke van de Recherche kan nagaan wie wat heeft aangemaakt/bewerkt/
// verwijderd. Optioneel filterbaar op naam van het lid dat de actie uitvoerde.
function beheerActiviteitenlog(session){
  const wrap = el(`<div>
    <div class="row" style="margin-bottom:16px">
      <div class="hint">Toont de laatste ${(db.activiteitenlog || []).length} acties (max. 300 bewaard), nieuwste bovenaan.</div>
      <div class="search-box">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="fFilterActor" placeholder="Filter op naam...">
      </div>
    </div>
    <div class="card" style="padding:0;overflow-x:auto"><table class="simple">
      <thead><tr><th>Tijdstip</th><th>Door</th><th>Actie</th><th>Dossier</th></tr></thead>
      <tbody id="logBody"></tbody>
    </table></div>
  </div>`);
  const body = wrap.querySelector("#logBody");
  function renderRows(filter){
    const entries = (db.activiteitenlog || []).filter(e => !filter || e.actor.toLowerCase().includes(filter.toLowerCase()));
    body.innerHTML = entries.length ? entries.map(e => `
      <tr>
        <td class="mono" style="white-space:nowrap">${e.tijdstip}</td>
        <td>${escapeHtml(e.actor)}</td>
        <td>${escapeHtml(e.actie)}</td>
        <td class="muted">${escapeHtml(e.dossierNaam) || "&mdash;"}</td>
      </tr>
    `).join("") : `<tr><td colspan="4" class="muted" style="text-align:center;padding:20px">Geen activiteit gevonden.</td></tr>`;
  }
  renderRows("");
  wrap.querySelector("#fFilterActor").addEventListener("input", (e) => renderRows(e.target.value));
  return wrap;
}

// Bepaalt wat de ingelogde gebruiker mag doen met een specifiek lid:
// "full"   = alles bewerken (naam, callsign, status, rol, specialisaties, eventueel adminrechten)
// "status" = enkel de status (Actief/Inactief/Verlof) wijzigen
// "none"   = niets, knop niet tonen
const MANAGE_RANG = { none: 0, status: 1, full: 2 };
function memberManageLevel(viewerSession, m){
  if (isAdmin(viewerSession)) return "full";
  // Een leiding/hoofdrechercheur mag altijd zijn EIGEN profiel volledig bewerken (callsign,
  // specialisaties, status, ...), ook al zou de regel hieronder ("leiding kan geen andere leiding
  // bewerken") dat anders blokkeren &mdash; die regel is enkel bedoeld om MEDE-leidinggevenden af te
  // schermen, niet om iemand buiten te sluiten van zijn eigen gegevens. Een andere leiding blijft
  // dus wel degelijk volledig onbereikbaar (zie verderop); enkel jezelf vormt de uitzondering.
  if (viewerSession.id === m.id) return "full";
  // AE-integratie: ledenbeheer is per eenheid gescheiden &mdash; leiding/hoofdrechercheur van de
  // Recherche beheert enkel Recherche-toewijzingen, leiding/hoofdrechercheur van de AE enkel
  // AE-toewijzingen. Een lid kan nu meerdere toewijzingen hebben; we bekijken elke eenheid waar de
  // viewer zelf een toewijzing in heeft, en houden het hoogste niveau over (zodat bv. een
  // Recherche-leiding die ook AE-lid is, een dubbel-toegewezen collega nog altijd volledig kan
  // beheren langs de Recherche-kant, ook al heeft die ook een AE-toewijzing die niet van haar is).
  let beste = "none";
  (viewerSession.toewijzingen || []).forEach(vt => {
    const gedeeld = toewijzingenVoorEenheid(m, vt.eenheid);
    if (!gedeeld.length) return;
    let niveau = "none";
    if (vt.rol === "leiding") niveau = gedeeld.some(mt => mt.rol === "leiding") ? "none" : "full";
    else if (vt.rol === "hoofdrechercheur") niveau = gedeeld.every(mt => mt.rol === "lid" || mt.rol === "opleiding") ? "status" : "none";
    if (MANAGE_RANG[niveau] > MANAGE_RANG[beste]) beste = niveau;
  });
  return beste;
}

// Nota's/waarschuwingen/sancties per lid (zie gesprek met Leiding): bewust NIET op het profiel
// zelf, enkel bereikbaar vanuit Ledenbeheer, en enkel voor Leiding (geen hoofdrechercheur/
// teamleider, en zeker niet het lid zelf) &mdash; dat maakt dit automatisch "afgeschermd" zonder er
// een aparte zichtbaarheidsregel op het profiel voor nodig te hebben.
const NOTA_TYPE_LABEL = { nota: "Nota", waarschuwing: "Waarschuwing", sanctie: "Sanctie" };
const NOTA_TYPE_CHIP = { nota: "chip-muted", waarschuwing: "chip-gold", sanctie: "chip-alert" };
function magNotasBeheren(session){
  return isAdmin(session) || heeftRol(session, ["leiding"]);
}
function genereerNotaId(){
  return "nt" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
// Nota's-modal voor één lid (Leiding-only): geschiedenis van nota's/waarschuwingen/sancties
// (nieuwste eerst), elk met type, tekst, auteur en datum, en onderaan een formulier om een nieuwe
// toe te voegen. De activiteitenlog-regel vermeldt bewust enkel het type en de betrokkene, niet de
// inhoud zelf &mdash; dat blijft enkel hier binnen dit scherm raadpleegbaar.
function openNotasForm(member){
  const renderLijst = () => {
    const live = db.members.find(x => x.id === member.id);
    const notas = (live && live.notas) || [];
    const sorted = notas.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return sorted.length ? sorted.map(n => `
      <div class="card" style="margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div>
            <span class="chip ${NOTA_TYPE_CHIP[n.type] || "chip-muted"}">${NOTA_TYPE_LABEL[n.type] || n.type}</span>
            <div class="hint" style="margin-top:6px">${n.auteur}${n.datum ? " &middot; " + n.datum : ""}</div>
          </div>
          <button class="btn btn-ghost btn-sm del-nota" data-id="${n.id}">Verwijderen</button>
        </div>
        <div class="muted" style="margin-top:10px;font-size:13px;white-space:pre-wrap">${escapeHtml(n.tekst)}</div>
      </div>
    `).join("") : `<div class="muted" style="font-size:13px">Nog geen nota's voor dit lid.</div>`;
  };
  openModal(`
    <div class="modal-head"><h2>Nota's &mdash; ${escapeHtml(member.naam)}</h2><button class="modal-close" id="mClose">&times;</button></div>
    <div id="notasLijst" style="margin-bottom:18px">${renderLijst()}</div>
    <div class="section-title" style="margin-bottom:10px;font-size:14px">Nieuwe nota toevoegen</div>
    <div class="field"><label>Type</label>
      <select id="fNotaType">${Object.keys(NOTA_TYPE_LABEL).map(k => `<option value="${k}">${NOTA_TYPE_LABEL[k]}</option>`).join("")}</select>
    </div>
    <div class="field"><label>Tekst</label><textarea id="fNotaTekst" rows="4" style="resize:vertical"></textarea></div>
    <button class="btn btn-gold" id="addNotaBtn" style="width:100%;justify-content:center">Toevoegen</button>
  `, true);
  document.getElementById("mClose").addEventListener("click", closeModal);
  const wire = () => {
    document.querySelectorAll(".del-nota").forEach(btn => {
      btn.addEventListener("click", () => {
        const notaId = btn.dataset.id;
        confirmModal("Deze nota verwijderen?", () => {
          const live = db.members.find(x => x.id === member.id);
          if (!live) return;
          const nota = (live.notas || []).find(n => n.id === notaId);
          live.notas = (live.notas || []).filter(n => n.id !== notaId);
          logActiviteit(getSession(), `${nota ? NOTA_TYPE_LABEL[nota.type] || "Nota" : "Nota"} verwijderd voor ${live.naam}`);
          DB.save(db);
          document.getElementById("notasLijst").innerHTML = renderLijst();
          wire();
          render();
        });
      });
    });
  };
  wire();
  document.getElementById("addNotaBtn").addEventListener("click", () => {
    const type = document.getElementById("fNotaType").value;
    const tekst = document.getElementById("fNotaTekst").value.trim();
    if (!tekst){ alert("Vul een tekst in."); return; }
    const live = db.members.find(x => x.id === member.id);
    if (!live){ alert("Dit lid bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
    if (!Array.isArray(live.notas)) live.notas = [];
    live.notas.push({ id: genereerNotaId(), type, tekst, auteur: getSession().naam, datum: nuAlsDatumTijd(), ts: Date.now() });
    logActiviteit(getSession(), `${NOTA_TYPE_LABEL[type]} toegevoegd voor ${live.naam}`);
    DB.save(db);
    document.getElementById("fNotaTekst").value = "";
    document.getElementById("notasLijst").innerHTML = renderLijst();
    wire();
    render();
  });
}
// Bouwt één ledentabel op (gedeeld door de "alles samen"-weergave voor een eenheidsleiding en de
// per-eenheid secties die de admin te zien krijgt). "rijen" is, net als in ledenTabelHtml, een
// lijst van {member, toewijzing}-paren i.p.v. een platte ledenlijst; "sorted" wordt doorgegeven
// i.p.v. opnieuw gesorteerd binnenin, zodat de omhoog/omlaag-pijltjes binnen de juiste groep
// blijven werken.
function ledenbeheerTabelHtml(session, rijen, eenheidKey){
  const sorted = rijen.slice().sort((a, b) => (a.member.volgorde ?? 0) - (b.member.volgorde ?? 0));
  const magNotas = magNotasBeheren(session);
  // Zie magVolgordeBeheren: niet langer enkel de admin, ook eigen eenheidsleiding mag haar eigen
  // lijst herordenen.
  const magHerorden = magVolgordeBeheren(session, eenheidKey);
  // Vaste kolombreedtes (table-layout:fixed), zelfde reden als in ledenTabelHtml hierboven. Laatste
  // kolom is iets breder geworden sinds de "Nota's"-knop (Leiding-only) er ook in past.
  const wrap = el(`<div class="card" style="padding:0;overflow-x:auto"><table class="simple" style="table-layout:fixed">
    <colgroup>${magHerorden ? `<col style="width:100px">` : ""}<col style="width:90px"><col style="width:120px"><col style="width:140px"><col style="width:170px"><col style="width:190px"><col style="width:220px"><col style="width:${magNotas ? "210" : "140"}px"></colgroup>
    <thead><tr>${magHerorden ? "<th></th>" : ""}<th>Status</th><th>Callsign</th><th>Naam</th><th>Discord ID</th><th>Rol</th><th>Specialisatie(s)</th><th style="position:sticky;right:0;background:#10182b"></th></tr></thead>
    <tbody></tbody>
  </table></div>`);
  const body = wrap.querySelector("tbody");
  sorted.forEach(({ member: m, toewijzing: t }, i) => {
    const level = memberManageLevel(session, m);
    const notasAantal = (m.notas || []).length;
    const tr = el(`<tr>
      ${magHerorden ? `<td style="white-space:nowrap;padding-right:6px">
        <button class="btn btn-ghost btn-sm move-up" data-id="${m.id}" style="padding:7px 9px;margin-right:4px${i === 0 ? ";opacity:.3;cursor:default" : ""}" ${i === 0 ? "disabled" : ""} title="Omhoog">&uarr;</button>
        <button class="btn btn-ghost btn-sm move-down" data-id="${m.id}" style="padding:7px 9px${i === sorted.length - 1 ? ";opacity:.3;cursor:default" : ""}" ${i === sorted.length - 1 ? "disabled" : ""} title="Omlaag">&darr;</button>
      </td>` : ""}
      <td><span class="chip ${statusChipClass(m.status)}">${m.status || "Actief"}</span></td>
      <td class="mono">${t.callsign || "&mdash;"}</td>
      <td style="font-weight:600">${escapeHtml(m.naam)}</td>
      <td class="muted mono" style="word-break:break-all;font-size:11.5px">${m.discordId || "&mdash;"}</td>
      <td><span class="chip ${rolChipClass(t.rol)}">${rolLabel(t.rol, t.eenheid)}</span></td>
      <td><div style="display:flex;flex-wrap:nowrap;gap:5px;overflow-x:auto;padding-bottom:2px">${t.specialisaties.map(s => `<span class="chip chip-muted" style="white-space:nowrap;flex:none;padding:3px 9px">${escapeHtml(specialisatieNaam(s))}</span>`).join("") || "&mdash;"}</div></td>
      <td style="text-align:right;position:sticky;right:0;background:var(--panel);box-shadow:-6px 0 8px -6px rgba(0,0,0,.4)">
        <div style="display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap">
          ${level !== "none" ? `<button class="btn btn-ghost btn-sm edit-m" data-id="${m.id}">${level === "status" ? "Status wijzigen" : "Bewerken"}</button>` : (!magNotas ? `<span class="muted" style="font-size:11px">Geen toegang</span>` : "")}
          ${magNotas ? `<button class="btn btn-ghost btn-sm notas-m" data-id="${m.id}">Nota's${notasAantal ? ` (${notasAantal})` : ""}</button>` : ""}
        </div>
      </td>
    </tr>`);
    if (level !== "none") tr.querySelector(".edit-m").addEventListener("click", () => openMemberForm(m, session));
    if (magNotas) tr.querySelector(".notas-m").addEventListener("click", () => openNotasForm(m));
    if (magHerorden){
      const upBtn = tr.querySelector(".move-up");
      const downBtn = tr.querySelector(".move-down");
      if (i > 0) upBtn.addEventListener("click", () => swapVolgorde(sorted.map(r => r.member), i, i - 1));
      if (i < sorted.length - 1) downBtn.addEventListener("click", () => swapVolgorde(sorted.map(r => r.member), i, i + 1));
    }
    body.appendChild(tr);
  });
  return wrap;
}

// Zoekscherm om een BESTAAND lid (ook één dat voor deze viewer op dit moment nergens in
// Ledenbeheer verschijnt, bv. na het verwijderen van zijn enige toewijzing in deze eenheid) een
// NIEUWE toewijzing te geven binnen de eigen eenheid van deze viewer &mdash; zie "+ Bestaand lid
// toewijzen" in beheerLeden. Bewust een eigen, kleine 2-staps flow i.p.v. rechtstreeks
// openMemberForm: dat formulier toont ook naam/Discord-ID/status, velden die een eenheidsleiding
// niet zomaar van een lid buiten haar eigen eenheid mag kunnen aanpassen (zie memberManageLevel).
// Stap 1 hieronder toont daarom enkel een naam, stap 2 enkel de nieuwe toewijzing zelf; pas NADAT
// die toewijzing is opgeslagen (en het lid dus effectief in de eigen eenheid zit) is het volledige
// bewerkformulier via de gewone tabel bereikbaar.
function openKiesBestaandLidForm(session){
  const viewerIsAdmin = isAdmin(session);
  const viewerEigenEenheid = eenhedenMetLeidingVan(session)[0] || eenhedenVan(session)[0] || "recherche";
  // Enkel de admin kan vrij kiezen in welke eenheid toegewezen wordt (die beheert toch al beide);
  // een gewone eenheidsleiding voegt altijd toe binnen haar eigen eenheid.
  let gekozenEenheid = viewerEigenEenheid;

  function kandidatenVoor(eenheidKey){
    // Leden die in deze eenheid al een toewijzing hebben, staan al gewoon in de tabel hierboven —
    // die hoeven hier niet nog eens getoond (voorkomt ook per ongeluk een 2de toewijzing aanmaken).
    return zichtbareLeden()
      .filter(m => !toewijzingenVoorEenheid(m, eenheidKey).length)
      .sort((a, b) => a.naam.localeCompare(b.naam));
  }

  function stapToewijzing(m){
    const specOpties = gekozenEenheid === "ae" ? aeSpecialisatieOpties("tactisch") : alleSpecialisaties();
    openModal(`
      <div class="modal-head"><h2>Toewijzing toevoegen &mdash; ${escapeHtml(m.naam)}</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="hint" style="margin-bottom:12px">Nieuwe toewijzing binnen ${gekozenEenheid === "ae" ? "AE" : "Recherche"} voor ${escapeHtml(m.naam)}.</div>
      ${gekozenEenheid === "ae" ? `<div class="field"><label>Afdeling</label>
        <select id="fAfdeling">
          <option value="tactisch">${AE_AFDELING_LABEL.tactisch}</option>
          <option value="interventie">${AE_AFDELING_LABEL.interventie}</option>
        </select></div>` : ""}
      <div class="field"><label>Rol</label>
        <select id="fRol">${(gekozenEenheid === "ae"
          ? [{ v: "lid", l: "Operator" }, { v: "hoofdrechercheur", l: "Teamleider" }]
          : [{ v: "opleiding", l: "Rechercheur in opleiding" }, { v: "lid", l: "Rechercheur" }, { v: "hoofdrechercheur", l: "Hoofdrechercheur" }]
        ).concat(viewerIsAdmin ? [{ v: "leiding", l: "Leiding" }] : []).map(o => `<option value="${o.v}">${o.l}</option>`).join("")}</select>
      </div>
      <div class="field"><label>Callsign / roepnaam (optioneel)</label><input id="fCallsign" class="mono" placeholder="${callsignPlaceholder(gekozenEenheid, "tactisch", "lid")}"></div>
      <div class="field"><label>Specialisatie(s)</label>
        <div id="specWrap">${specialisatieCheckboxenHtml(specOpties, [], "fSpec")}</div>
      </div>
      <div style="display:flex;gap:10px"><button class="btn btn-gold" id="saveToewijzingBtn">Toewijzing toevoegen</button></div>
    `);
    document.getElementById("mClose").addEventListener("click", closeModal);
    const afdelingSel = document.getElementById("fAfdeling");
    if (afdelingSel){
      afdelingSel.addEventListener("change", () => {
        document.getElementById("specWrap").innerHTML = specialisatieCheckboxenHtml(aeSpecialisatieOpties(afdelingSel.value), [], "fSpec");
      });
    }
    document.getElementById("saveToewijzingBtn").addEventListener("click", () => {
      const liveMember = db.members.find(x => x.id === m.id);
      if (!liveMember){ alert("Dit lid bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      const afdeling = gekozenEenheid === "ae" ? (afdelingSel ? afdelingSel.value : "tactisch") : null;
      const nieuw = {
        eenheid: gekozenEenheid,
        afdeling,
        rol: document.getElementById("fRol").value,
        callsign: document.getElementById("fCallsign").value.trim(),
        specialisaties: Array.from(document.querySelectorAll(".fSpec:checked")).map(c => c.value),
        kandidaatSpecialisaties: [],
        kandidaatBasis: false,
        kandidaatCustom: []
      };
      if (!Array.isArray(liveMember.toewijzingen)) liveMember.toewijzingen = [];
      liveMember.toewijzingen.push(nieuw);
      logActiviteit(getSession(), `Toewijzing ${gekozenEenheid === "ae" ? "AE" : "Recherche"} toegevoegd voor ${liveMember.naam}`);
      DB.save(db);
      closeModal();
      render();
    });
  }

  function tekenStap1(){
    openModal(`
      <div class="modal-head"><h2>Bestaand lid toewijzen</h2><button class="modal-close" id="mClose">&times;</button></div>
      <div class="hint" style="margin-bottom:12px">Zoek een lid op naam om er een nieuwe toewijzing aan toe te voegen &mdash; bijvoorbeeld om een eerder verwijderde toewijzing terug toe te voegen.</div>
      ${viewerIsAdmin ? `<div class="field"><label>Eenheid</label>
        <select id="fEenheidKeuze">
          <option value="recherche" ${gekozenEenheid !== "ae" ? "selected" : ""}>Recherche</option>
          <option value="ae" ${gekozenEenheid === "ae" ? "selected" : ""}>AE</option>
        </select></div>` : `<div class="hint" style="margin-bottom:12px">Eenheid: ${gekozenEenheid === "ae" ? "AE" : "Recherche"}</div>`}
      <div class="field"><label>Naam</label><input id="fZoekLid" placeholder="Typ om te zoeken&hellip;"></div>
      <div id="kiesLidLijst" style="max-height:320px;overflow-y:auto"></div>
    `, true);
    document.getElementById("mClose").addEventListener("click", closeModal);
    const eenheidSel = document.getElementById("fEenheidKeuze");
    if (eenheidSel) eenheidSel.addEventListener("change", () => { gekozenEenheid = eenheidSel.value; tekenStap1(); });
    const lijstEl = document.getElementById("kiesLidLijst");
    const kandidaten = kandidatenVoor(gekozenEenheid);
    const tekenLijst = () => {
      const q = document.getElementById("fZoekLid").value.trim().toLowerCase();
      const gefilterd = q ? kandidaten.filter(m => m.naam.toLowerCase().includes(q)) : kandidaten;
      lijstEl.innerHTML = gefilterd.length
        ? gefilterd.map(m => `<div class="row kiesLidRow" data-id="${m.id}" style="cursor:pointer;padding:8px 0"><div style="font-weight:600">${escapeHtml(m.naam)}</div></div>`).join("")
        : `<div class="muted" style="font-size:13px;padding:8px 0">Geen leden gevonden (iedereen heeft hier al een toewijzing, of er zijn geen andere leden).</div>`;
      lijstEl.querySelectorAll(".kiesLidRow").forEach(row => {
        row.addEventListener("click", () => {
          const m = db.members.find(x => x.id === Number(row.dataset.id));
          if (m) stapToewijzing(m);
        });
      });
    };
    document.getElementById("fZoekLid").addEventListener("input", tekenLijst);
    tekenLijst();
  }
  tekenStap1();
}
function beheerLeden(session){
  const viewerIsAdmin = isAdmin(session);
  const viewerMagToevoegen = heeftRol(session, ["leiding"]);
  const zichtbareEenheden = zichtbareEenhedenVoor(session);
  // Of de groepskop (Recherche/AE) getoond wordt: zodra deze viewer meer dan één eenheid te zien
  // krijgt (de admin, of een lid dat zelf zowel Recherche als AE combineert) is dat onderscheid
  // nuttig; ziet iemand toch maar één eenheid, dan is een kop boven de enige tabel overbodig.
  const toonGroepsKop = zichtbareEenheden.length > 1;
  const alleZichtbaar = zichtbareLeden();
  const viewerMagSpecBeheren = beheerbareSpecialisatieGroepen(session).length > 0;
  const wrap = el(`<div>
    <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap">
      ${viewerMagToevoegen ? `<button class="btn btn-gold btn-sm" id="addMemberBtn">+ Lid toevoegen</button>` : ""}
      ${viewerMagToevoegen ? `<button class="btn btn-ghost btn-sm" id="bestaandLidBtn">+ Bestaand lid toewijzen</button>` : ""}
      ${viewerMagSpecBeheren ? `<button class="btn btn-ghost btn-sm" id="specialisatiesBtn">Specialisaties beheren</button>` : ""}
    </div>
    <div id="ledenbeheerGroepen"></div>
  </div>`);
  const groepenWrap = wrap.querySelector("#ledenbeheerGroepen");
  // Eén groep (Recherche of AE) toevoegen; AE wordt daarbinnen nog eens opgesplitst in haar twee
  // afdelingen (elk met hun eigen rollen/specialisaties), ook wanneer de viewer geen admin is &mdash;
  // dat onderscheid is voor een AE-leiding/teamleider altijd nuttig, niet enkel voor de admin.
  const voegGroepToe = (eenheidKey, titel) => {
    if (eenheidKey === "ae"){
      let aeKopGetoond = false;
      ["tactisch", "interventie"].forEach(afdelingKey => {
        const rijen = ledenRijenVoor(alleZichtbaar, "ae", afdelingKey);
        if (!rijen.length) return;
        if (toonGroepsKop && !aeKopGetoond){
          groepenWrap.appendChild(el(`<div class="muted" style="font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;margin:${groepenWrap.children.length ? "20px" : "0"} 0 8px">${titel}</div>`));
          aeKopGetoond = true;
        }
        groepenWrap.appendChild(el(`<div class="muted" style="font-size:11px;font-weight:600;margin:${groepenWrap.children.length ? "14px" : "0"} 0 6px">${AE_AFDELING_LABEL[afdelingKey]}</div>`));
        groepenWrap.appendChild(ledenbeheerTabelHtml(session, rijen, eenheidKey));
      });
    } else {
      const rijen = ledenRijenVoor(alleZichtbaar, "recherche");
      if (!rijen.length) return;
      if (toonGroepsKop) groepenWrap.appendChild(el(`<div class="muted" style="font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;margin:${groepenWrap.children.length ? "20px" : "0"} 0 8px">${titel}</div>`));
      groepenWrap.appendChild(ledenbeheerTabelHtml(session, rijen, eenheidKey));
    }
  };
  // AE-integratie: net als bij Dossiers mag dit niet door elkaar staan &mdash; eerst alle
  // Recherche-leden onder een duidelijke kop, daaronder de AE-leden (zelf nog opgesplitst).
  zichtbareEenheden.forEach(eenheidKey => voegGroepToe(eenheidKey, eenheidKey === "ae" ? "AE" : "Recherche"));
  if (viewerMagToevoegen){
    wrap.querySelector("#addMemberBtn").addEventListener("click", () => openMemberForm(null, session));
    // Oplossing voor een lid dat (per ongeluk) geen toewijzing meer heeft binnen de eigen
    // eenhe(i)d(en) van deze viewer &mdash; bv. na het verwijderen van zijn enige AE-toewijzing &mdash;
    // en daardoor niet meer in bovenstaande tabel(len) voorkomt: zoek het lid op over ALLE leden
    // (ongeacht eenheid) en open meteen zijn bewerkformulier. Dat formulier start vanzelf met een
    // lege nieuwe toewijzing in de eigen eenheid van deze viewer zodra het lid er voor hem/haar
    // nog geen had (zie openMemberForm/toewijzingenVoorViewer), dus "terug toewijzen" is dan gewoon
    // die nieuwe toewijzing invullen en opslaan.
    wrap.querySelector("#bestaandLidBtn").addEventListener("click", () => openKiesBestaandLidForm(session));
  }
  if (viewerMagSpecBeheren){
    wrap.querySelector("#specialisatiesBtn").addEventListener("click", () => openSpecialisatiesBeheerForm(session));
  }
  return wrap;
}

// Mag deze sessie de volgorde van leden binnen deze eenheid aanpassen (omhoog/omlaag in
// Ledenbeheer)? Vroeger enkel de admin &mdash; dat sloot ook gewone eenheidsleiding uit van haar
// eigen lijst (bv. AE-leiding die de AE-volgorde niet kon aanpassen). Nu: admin altijd, en
// daarnaast wie zelf "leiding" is binnen precies deze eenheid (los van een eventuele afdeling).
function magVolgordeBeheren(session, eenheidKey){
  if (isAdmin(session)) return true;
  return toewijzingenVoorEenheid(session, eenheidKey).some(t => t.rol === "leiding");
}
// Wisselt de volgorde-waarde van twee leden (in de huidig gesorteerde lijst) om, zodat admin/
// eenheidsleiding (zie magVolgordeBeheren) leden met pijltjes kan verslepen in de Ledenbeheer-tabel;
// de volgorde geldt ook in de publieke Ledenlijst.
function swapVolgorde(sortedList, i, j){
  const a = sortedList[i], b = sortedList[j];
  const tmp = a.volgorde;
  a.volgorde = b.volgorde;
  b.volgorde = tmp;
  DB.save(db);
  render();
}

// Genereert een nieuwe toegangscode die nog niet bestaat (kans op botsing is miniem, maar zo
// uitgesloten). Geeft een Promise<string> terug: uniciteit wordt nu via een gerichte get() op
// de kandidaat-code in toegangscodesRef gecontroleerd (nooit een list() over alle codes), dus dit
// kan niet meer synchroon. Gedeeld tussen het automatisch aanmaken bij een nieuw lid en het
// handmatige "+ Code genereren" in Toegangscodesbeheer.
function genereerUniekeToegangscodeAsync(){
  const probeer = () => {
    const code = Math.random().toString(36).slice(2, 6).toUpperCase() + Math.floor(1000 + Math.random() * 9000);
    return toegangscodesRef.doc(code).get().then(snap => snap.exists ? probeer() : code);
  };
  return probeer();
}

// Nieuwe, lege toewijzing voor een gegeven eenheid, met zinvolle standaardwaarden per eenheid
// (zelfde standaard-rol als voorheen: "Rechercheur in opleiding" bij Recherche, "Operator" bij AE).
// kandidaatBasis start hier bewust expliciet op false (i.p.v. ongedefinieerd) zodat de
// grandfather-migratie in migrateDb (die enkel ongedefinieerde waarden ophaalt uit de rol) een
// kersverse toewijzing niet alsnog automatisch kandidaat maakt &mdash; Leiding moet dat voortaan altijd
// zelf aanvinken in het kandidatenbeheer, net als bij een specialisatie.
function nieuweToewijzing(eenheidKey){
  return { eenheid: eenheidKey, afdeling: eenheidKey === "ae" ? "tactisch" : null, rol: eenheidKey === "ae" ? "lid" : "opleiding", specialisaties: [], callsign: "", kandidaatSpecialisaties: [], kandidaatBasis: false, kandidaatCustom: [] };
}
function openMemberForm(member, viewerSession){
  // Zie openSimpleDocForm hierboven: enkel het ID bewaren, bij opslaan altijd live opzoeken.
  const memberId = member ? member.id : null;
  const isNew = !member;
  const m = member || { id: null, naam: "", discordId: "", status: "Actief", admin: false, toewijzingen: [] };
  const viewerIsAdmin = isAdmin(viewerSession);
  // Enkel leiding kan een nieuw lid aanmaken (zie beheerLeden), dus bij "isNew" mag alles.
  // Bij een bestaand lid bepaalt memberManageLevel of de viewer alles mag, of enkel de status
  // (teamleider/hoofdrechercheur t.o.v. de leden onder hem).
  const level = isNew ? "full" : memberManageLevel(viewerSession, m);
  const statusOnly = level === "status";
  // Een niet-admin leiding/hoofdrechercheur die zijn EIGEN profiel bewerkt (zie memberManageLevel
  // hierboven) mag zijn bestaande toewijzingen aanpassen, maar geen gloednieuwe toewijzing aan
  // zichzelf toekennen (dat blijft iets voor leiding t.o.v. ANDEREN, of voor de admin) &mdash; dus
  // geen "+ Toewijzing toevoegen"-knop in dat geval.
  const isSelfEdit = !isNew && viewerSession.id === m.id;
  const magToewijzingToevoegen = viewerIsAdmin || !isSelfEdit;
  // Welke eenhe(i)d(en) heeft de viewer zelf? Gebruikt om te bepalen welke toewijzingen van een
  // bestaand lid deze viewer mag zien/bewerken (verderop, toewijzingenVoorViewer).
  const viewerEenheden = eenhedenVan(viewerSession);
  // De standaardeenheid voor een GEHEEL NIEUWE toewijzing (nieuw lid, of "+ Toewijzing toevoegen")
  // moet specifiek de eenheid zijn waar deze viewer zelf leiding is &mdash; niet zomaar de eerste
  // eenheid waar ze toevallig een (lagere) toewijzing in heeft. Enkel de admin kan vrij kiezen.
  const viewerEigenEenheid = eenhedenMetLeidingVan(viewerSession)[0] || viewerEenheden[0] || "recherche";
  // AE-integratie: een lid kan tegelijk Recherche- en AE-toewijzingen hebben (of binnen de AE beide
  // afdelingen) &mdash; elk met een eigen rol/specialisaties/callsign. Net als bij Dossiers/
  // Statistieken/Ledenbeheer blijft dat "niet door elkaar": een niet-admin viewer ziet/bewerkt hier
  // enkel de toewijzingen in een eenheid die hij zelf ook heeft; een toewijzing van de andere dienst
  // bestaat voor hem gewoon niet in dit formulier. De admin ziet/bewerkt altijd alles.
  const toewijzingenVoorViewer = viewerIsAdmin ? (m.toewijzingen || []) : (m.toewijzingen || []).filter(t => viewerEenheden.includes(t.eenheid));
  // Werkkopie waarop dit formulier verder bouwt; een nieuw lid (of een lid zonder voor deze viewer
  // zichtbare toewijzing) start met één lege toewijzing in de eigen eenheid van de viewer.
  const werkToewijzingen = statusOnly ? [] : (toewijzingenVoorViewer.length
    ? toewijzingenVoorViewer.map(t => ({ ...t, specialisaties: (t.specialisaties || []).slice() }))
    : [nieuweToewijzing(viewerIsAdmin ? "recherche" : viewerEigenEenheid)]);

  function rolOptiesVoor(eenheidKey){
    if (eenheidKey === "ae") return [{ v: "lid", l: "Operator" }, { v: "hoofdrechercheur", l: "Teamleider" }].concat(viewerIsAdmin ? [{ v: "leiding", l: "Leiding" }] : []);
    return [{ v: "opleiding", l: "Rechercheur in opleiding" }, { v: "lid", l: "Rechercheur" }, { v: "hoofdrechercheur", l: "Hoofdrechercheur" }].concat(viewerIsAdmin ? [{ v: "leiding", l: "Leiding" }] : []);
  }
  function toewijzingBlokHtml(t, idx){
    const isAe = t.eenheid === "ae";
    const canEditEenheid = viewerIsAdmin; // niet-admin voegt altijd toe binnen de eigen eenheid
    const specOpties = isAe ? aeSpecialisatieOpties(t.afdeling || "tactisch") : alleSpecialisaties();
    return `
      <div class="card" data-toewijzing-idx="${idx}" style="margin-bottom:12px">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
          <div class="field" style="flex:1;min-width:140px;margin:0"><label>Eenheid</label>
            ${canEditEenheid
              ? `<select class="tEenheid"><option value="recherche" ${!isAe ? "selected" : ""}>Recherche</option><option value="ae" ${isAe ? "selected" : ""}>AE</option></select>`
              : `<div class="muted" style="font-size:14px;padding:10px 0">${isAe ? "AE" : "Recherche"}</div>`}
          </div>
          ${isAe ? `<div class="field" style="flex:1;min-width:170px;margin:0"><label>Afdeling</label>
            <select class="tAfdeling">
              <option value="tactisch" ${(t.afdeling || "tactisch") === "tactisch" ? "selected" : ""}>${AE_AFDELING_LABEL.tactisch}</option>
              <option value="interventie" ${t.afdeling === "interventie" ? "selected" : ""}>${AE_AFDELING_LABEL.interventie}</option>
            </select></div>` : ""}
          <div class="field" style="flex:1;min-width:150px;margin:0"><label>Rol</label>
            ${(t.rol === "leiding" && !viewerIsAdmin)
              ? `<div class="muted" style="font-size:14px;padding:10px 0">Leiding</div>`
              : `<select class="tRol">${rolOptiesVoor(t.eenheid).map(o => `<option value="${o.v}" ${t.rol === o.v ? "selected" : ""}>${o.l}</option>`).join("")}</select>`}
          </div>
          <div class="field" style="flex:1;min-width:160px;margin:0"><label>Callsign / roepnaam (optioneel)</label>
            <input class="tCallsign mono" value="${t.callsign || ""}" placeholder="${callsignPlaceholder(t.eenheid, isAe ? (t.afdeling || "tactisch") : null, t.rol)}">
          </div>
        </div>
        ${!viewerIsAdmin ? `<div class="hint" style="margin:-4px 0 10px">Enkel admin kan iemand leiding maken.</div>` : ""}
        <div class="field" style="margin-bottom:0"><label>Specialisatie(s)</label>
          <div>${specialisatieCheckboxenHtml(specOpties, t.specialisaties, "tSpec")}</div>
        </div>
        ${werkToewijzingen.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm verwijder-toewijzing" style="margin-top:10px;color:#e2a0a0">Deze toewijzing verwijderen</button>` : ""}
      </div>`;
  }

  openModal(`
    <div class="modal-head"><h2>${isNew ? "Lid toevoegen" : (statusOnly ? "Status wijzigen" : "Lid bewerken")}</h2><button class="modal-close" id="mClose">&times;</button></div>
    ${statusOnly ? `<div class="hint" style="margin-bottom:14px">${escapeHtml(m.naam)} &mdash; je mag enkel de status van dit lid wijzigen.</div>` : ""}
    ${!statusOnly ? `
    <div class="field"><label>Naam</label><input id="fNaam" value="${escapeHtml(m.naam)}"></div>
    <div class="field"><label>Discord ID (optioneel)</label><input id="fDiscordId" class="mono" value="${m.discordId || ""}"></div>` : ""}
    <div class="field"><label>Status</label>
      <select id="fStatus">
        <option value="Actief" ${(m.status || "Actief") === "Actief" ? "selected" : ""}>Actief</option>
        <option value="Inactief" ${m.status === "Inactief" ? "selected" : ""}>Inactief</option>
        <option value="Verlof" ${m.status === "Verlof" ? "selected" : ""}>Verlof</option>
      </select>
    </div>
    ${!statusOnly && !isNew ? `<div class="field"><label>Lid sinds (optioneel)</label><input class="mono" id="fLidSinds" value="${m.lidSinds || ""}" placeholder="DD/MM/JJJJ" maxlength="10"></div>` : ""}
    ${!statusOnly ? `
    <div class="section-title" style="font-size:14px;margin:18px 0 10px">Toewijzingen</div>
    <div class="hint" style="margin-bottom:12px">Eén lid kan actief zijn binnen meerdere diensten tegelijk (bv. zowel Recherche als AE), of binnen beide AE-afdelingen &mdash; voeg dan gewoon een extra toewijzing toe, elk met een eigen rol, specialisatie(s) en callsign.</div>
    <div id="toewijzingenWrap"></div>
    ${magToewijzingToevoegen ? `<button type="button" class="btn btn-ghost btn-sm" id="addToewijzingBtn" style="margin-bottom:16px">+ Toewijzing toevoegen</button>` : ""}
    ${viewerIsAdmin ? `<div class="field" id="adminField" style="display:none">
      <label>Adminrechten</label>
      <label style="font-size:13px;font-weight:400;text-transform:none;letter-spacing:0"><input type="checkbox" id="fAdmin" ${m.admin ? "checked" : ""}> Leiding met adminrechten &mdash; mag dossiers/leden van beide eenheden volledig bewerken</label>
    </div>` : ""}` : ""}
    <div style="display:flex;gap:10px;margin-top:10px">
      <button class="btn btn-gold" id="saveMember">Opslaan</button>
      ${!isNew && !statusOnly ? `<button class="btn btn-danger" id="deleteMember">Verwijderen</button>` : ""}
    </div>
  `);
  document.getElementById("mClose").addEventListener("click", closeModal);
  const fLidSindsEl = document.getElementById("fLidSinds");
  if (fLidSindsEl) fLidSindsEl.addEventListener("input", (e) => { e.target.value = fmtDateInput(e.target.value); markeerVeldGeldigheid(e.target, e.target.value, (v) => !v || datumIsGeldig(v)); });

  // Leest de huidige DOM-waarden van elk toewijzingsblok terug in werkToewijzingen, zodat die niet
  // verloren gaan wanneer we (door een andere wijziging elders) de hele lijst herbouwen.
  function syncWerkToewijzingenVanuitDom(){
    if (!toewijzingenWrapEl) return;
    toewijzingenWrapEl.querySelectorAll("[data-toewijzing-idx]").forEach(blok => {
      const idx = Number(blok.dataset.toewijzingIdx);
      const t = werkToewijzingen[idx];
      if (!t) return;
      const eenheidSel = blok.querySelector(".tEenheid");
      if (eenheidSel) t.eenheid = eenheidSel.value;
      const afdelingSel = blok.querySelector(".tAfdeling");
      if (afdelingSel) t.afdeling = afdelingSel.value;
      const rolSel = blok.querySelector(".tRol");
      if (rolSel) t.rol = rolSel.value;
      const callsignInput = blok.querySelector(".tCallsign");
      if (callsignInput) t.callsign = callsignInput.value;
      t.specialisaties = Array.from(blok.querySelectorAll(".tSpec:checked")).map(c => c.value);
    });
  }

  let toewijzingenWrapEl = null;
  let adminFieldEl = null;
  if (!statusOnly){
    toewijzingenWrapEl = document.getElementById("toewijzingenWrap");
    adminFieldEl = document.getElementById("adminField"); // enkel aanwezig voor de admin

    function hertekenToewijzingen(){
      toewijzingenWrapEl.innerHTML = werkToewijzingen.map((t, idx) => toewijzingBlokHtml(t, idx)).join("");
      toewijzingenWrapEl.querySelectorAll("[data-toewijzing-idx]").forEach(blok => {
        const idx = Number(blok.dataset.toewijzingIdx);
        const eenheidSel = blok.querySelector(".tEenheid");
        if (eenheidSel) eenheidSel.addEventListener("change", () => {
          syncWerkToewijzingenVanuitDom();
          // Bij wissel van eenheid zijn afdeling/rol/specialisaties van de vorige eenheid niet meer
          // geldig; terugvallen op een zinvolle standaard voor de nieuw gekozen eenheid.
          Object.assign(werkToewijzingen[idx], nieuweToewijzing(eenheidSel.value));
          hertekenToewijzingen();
        });
        const afdelingSel = blok.querySelector(".tAfdeling");
        if (afdelingSel) afdelingSel.addEventListener("change", () => {
          syncWerkToewijzingenVanuitDom();
          werkToewijzingen[idx].specialisaties = [];
          hertekenToewijzingen();
        });
        const rolSel = blok.querySelector(".tRol");
        if (rolSel) rolSel.addEventListener("change", () => {
          syncWerkToewijzingenVanuitDom();
          if (adminFieldEl) adminFieldEl.style.display = werkToewijzingen.some(x => x.rol === "leiding") ? "flex" : "none";
          hertekenToewijzingen();
        });
        const verwijderBtn = blok.querySelector(".verwijder-toewijzing");
        if (verwijderBtn) verwijderBtn.addEventListener("click", () => {
          syncWerkToewijzingenVanuitDom();
          werkToewijzingen.splice(idx, 1);
          hertekenToewijzingen();
        });
      });
      if (adminFieldEl) adminFieldEl.style.display = werkToewijzingen.some(t => t.rol === "leiding") ? "flex" : "none";
    }
    hertekenToewijzingen();

    const addToewijzingBtn = document.getElementById("addToewijzingBtn");
    if (addToewijzingBtn) addToewijzingBtn.addEventListener("click", () => {
      syncWerkToewijzingenVanuitDom();
      werkToewijzingen.push(nieuweToewijzing(viewerIsAdmin ? "recherche" : viewerEigenEenheid));
      hertekenToewijzingen();
    });
  }

  document.getElementById("saveMember").addEventListener("click", () => {
    const status = document.getElementById("fStatus").value;
    if (statusOnly){
      const liveMember = vindLeefMember(memberId);
      if (!liveMember){ alert("Dit lid bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      // Enkel de status wordt aangepast; alle andere velden blijven exact zoals ze waren.
      liveMember.status = status;
      logActiviteit(viewerSession, `Status gewijzigd naar "${status}": "${liveMember.naam}"`);
      DB.save(db);
      closeModal();
      render();
      return;
    }
    syncWerkToewijzingenVanuitDom();
    const naam = document.getElementById("fNaam").value.trim();
    const discordId = document.getElementById("fDiscordId").value.trim();
    if (!naam) return;
    if (!werkToewijzingen.length){ alert("Een lid moet minstens één toewijzing hebben (Recherche en/of AE)."); return; }
    // Vroeger werden Recherche-specialisaties hier afgekapt op maximum 3 (een conventie uit de tijd
    // dat er enkel OBN/CSI/GO bestonden); nu specialisaties vrij aan te maken zijn via Beheer, zou
    // die cap een 4e (nieuwe) specialisatie stilletjes afknippen bij het opslaan — vandaar weg.
    const schoneToewijzingen = werkToewijzingen.map(t => ({
      eenheid: t.eenheid,
      afdeling: t.eenheid === "ae" ? (t.afdeling || "tactisch") : null,
      rol: t.rol,
      specialisaties: t.specialisaties,
      callsign: (t.callsign || "").trim()
    }));
    // Enkel een admin-viewer mag adminrechten toekennen of afnemen; anders blijft de bestaande
    // waarde ongewijzigd. Adminrechten zijn enkel zinvol als er ergens een "leiding"-toewijzing is.
    const heeftLeiding = schoneToewijzingen.some(t => t.rol === "leiding");
    const admin = viewerIsAdmin
      ? (heeftLeiding && document.getElementById("fAdmin").checked)
      : (heeftLeiding && !!m.admin);
    if (isNew){
      const volgorde = Math.max(0, ...db.members.map(x => x.volgorde ?? 0)) + 1;
      const newId = db.nextMemberId++;
      // Nieuw lid krijgt "lid sinds" automatisch de datum van vandaag (zie persoonlijk profiel);
      // bestaande leden van vóór dit veld bestond, vult leiding/admin hieronder handmatig in.
      db.members.push({ id: newId, naam, discordId, status, admin, volgorde, toewijzingen: schoneToewijzingen, lidSinds: nuAlsDatum(), laatstActief: null, profielFoto: null, bio: "", verjaardag: "", heeftCode: false });
      // Elk lid krijgt meteen zijn eigen toegangscode aangemaakt &mdash; een lid heeft nooit
      // meerdere codes tegelijk (zie ook beheerCodes). Dit gebeurt nu async (zie toegangscodesRef
      // hierboven): het lid verschijnt meteen, de code volgt zodra de aanmaak klaar is.
      genereerUniekeToegangscodeAsync().then(code => {
        const batch = firebase.firestore().batch();
        batch.set(toegangscodesRef.doc(code), { memberId: newId });
        batch.set(ledencodesRef.doc(String(newId)), { code });
        return batch.commit();
      }).then(() => {
        const m = db.members.find(x => x.id === newId);
        if (m) m.heeftCode = true;
        DB.save(db);
      }).catch(err => console.error("Aanmaken toegangscode voor nieuw lid mislukt:", err));
      logActiviteit(viewerSession, `Lid toegevoegd: "${naam}"`);
    } else {
      const liveMember = vindLeefMember(memberId);
      if (!liveMember){ alert("Dit lid bestaat niet meer (intussen verwijderd?). De pagina wordt ververst."); closeModal(); render(); return; }
      liveMember.naam = naam; liveMember.discordId = discordId; liveMember.status = status; liveMember.admin = admin;
      const lidSindsEl = document.getElementById("fLidSinds");
      if (lidSindsEl){
        const v = lidSindsEl.value.trim();
        liveMember.lidSinds = v ? (datumIsGeldig(v) ? v : liveMember.lidSinds) : null;
      }
      // Een niet-admin viewer ziet/bewerkt hier enkel de toewijzingen van zijn eigen eenhe(i)d(en)
      // (zie toewijzingenVoorViewer hierboven); de toewijzingen van de andere dienst, die hij hier
      // nooit te zien kreeg, blijven dus exact zoals ze waren.
      if (viewerIsAdmin){
        liveMember.toewijzingen = schoneToewijzingen;
      } else {
        const andereToewijzingen = (liveMember.toewijzingen || []).filter(t => !viewerEenheden.includes(t.eenheid));
        liveMember.toewijzingen = andereToewijzingen.concat(schoneToewijzingen);
      }
      logActiviteit(viewerSession, `Lid bewerkt: "${naam}"`);
    }
    DB.save(db);
    closeModal();
    render();
  });
  if (!isNew && !statusOnly){
    document.getElementById("deleteMember").addEventListener("click", () => {
      const liveMember = vindLeefMember(memberId);
      const naamVoorLog = liveMember ? liveMember.naam : member.naam;
      db.members = db.members.filter(x => x.id !== memberId);
      logActiviteit(viewerSession, `Lid verwijderd: "${naamVoorLog}"`);
      DB.save(db);
      closeModal();
      render();
      // Eventuele toegangscode apart opruimen in de nieuwe collecties (niet meer onderdeel van
      // db.save hierboven) — via een gerichte get() op het lid-ID, nooit een list() over alles.
      ledencodesRef.doc(String(memberId)).get().then(snap => {
        if (!snap.exists) return;
        const code = snap.data().code;
        const batch = firebase.firestore().batch();
        batch.delete(toegangscodesRef.doc(code));
        batch.delete(ledencodesRef.doc(String(memberId)));
        return batch.commit();
      }).catch(err => console.error("Opruimen toegangscode van verwijderd lid mislukt:", err));
    });
  }
}

// AE-integratie: statistieken worden per eenheid berekend/getoond (zie beheerStatistieken), dus
// onderstaande helpers filteren leden/dossiers altijd eerst op eenheid.
function zichtbareLedenVanEenheid(eenheidKey){
  return zichtbareLeden().filter(m => toewijzingenVoorEenheid(m, eenheidKey).length > 0);
}
function dossiersVanEenheid(eenheidKey){
  return db.dossiers.filter(d => (d.eenheid || "recherche") === eenheidKey);
}
// Berekent, per lid (van één eenheid), hoeveel documenten ze opstelden, hoeveel aanvullingen ze
// toevoegden, en hoe vaak ze als "aanwezig" aangeduid staan &mdash; over alle dossiers van die
// eenheid heen. Auteur/aanvulling worden gematcht op naam (zoals overal in de app, een
// momentopname bij het opstellen); aanwezig wordt gematcht op lid-ID (blijft dus kloppen ook na
// een naamswijziging).
// dossierId: optioneel &mdash; als meegegeven, tellen enkel documenten/aanvullingen/aanwezigheden
// van dát ene dossier mee (zie beheerStatistieken-filter), anders over alle dossiers van de eenheid.
function computeMemberStats(dossierId, eenheidKey){
  // byNaam loopt over ALLE leden (ook verborgen), anders klopt de matching niet meer zodra een
  // verborgen lid ooit een document/aanvulling opstelde; stats zelf bevat enkel zichtbare leden
  // van de gevraagde eenheid, dus andere bijdrages tellen simpelweg niet mee hieronder.
  const byNaam = {};
  db.members.forEach(m => { byNaam[m.naam] = m.id; });
  const stats = {};
  zichtbareLedenVanEenheid(eenheidKey).forEach(m => { stats[m.id] = { member: m, documenten: 0, aanvullingen: 0, aanwezig: 0 }; });
  const dossiersVanDezeEenheid = dossiersVanEenheid(eenheidKey);
  const dossiersVoorStats = dossierId ? dossiersVanDezeEenheid.filter(d => d.id === dossierId) : dossiersVanDezeEenheid;
  dossiersVoorStats.forEach(d => {
    (d.documenten || []).forEach(doc => {
      if (doc.auteur && byNaam[doc.auteur] !== undefined && stats[byNaam[doc.auteur]]) stats[byNaam[doc.auteur]].documenten++;
      (doc.aanvullingen || []).forEach(a => {
        if (a.auteur && byNaam[a.auteur] !== undefined && stats[byNaam[a.auteur]]) stats[byNaam[a.auteur]].aanvullingen++;
      });
      (doc.aanwezigen || []).forEach(entry => { const id = aanwezigeIdVan(entry); if (stats[id]) stats[id].aanwezig++; });
    });
  });
  return Object.values(stats);
}
// Zelfde telling als computeMemberStats hierboven, maar dan voor één welbepaald lid, over ALLE
// dossiers heen (dus niet per eenheid gefilterd) &mdash; gebruikt voor het "Mijn overzicht"-blokje
// op het dashboard (zie renderHome), zodat een lid dat zowel bij Recherche als AE actief is zijn
// volledige eigen bijdrage ziet, niet enkel die van één eenheid.
function computeEigenStats(session){
  const result = { documenten: 0, aanvullingen: 0, aanwezig: 0 };
  if (!session) return result;
  db.dossiers.forEach(d => {
    (d.documenten || []).forEach(doc => {
      if (doc.auteur === session.naam) result.documenten++;
      (doc.aanvullingen || []).forEach(a => { if (a.auteur === session.naam) result.aanvullingen++; });
      if ((doc.aanwezigen || []).some(entry => aanwezigeIdVan(entry) === session.id)) result.aanwezig++;
    });
  });
  return result;
}
// Telt het aantal documenten per brede categorie (niet per los type, anders wordt een taartdiagram
// met 10 flinterdunne taartpunten onleesbaar). Een "Melding" telt bewust niet mee in deze grafiek
// &mdash; dat is geen eigen werk van een lid, maar het vertrekpunt van het dossier. Enkel over de
// dossiers van de gevraagde eenheid; bij AE-dossiers komen in de praktijk enkel Briefing, Opdracht
// en Actie-verslag voor (zie getAvailableDocTypes), de rest van deze tellingen blijft daar dan op 0.
function computeDocKindStats(dossierId, eenheidKey){
  const tellingen = {
    "Algemene verslagen & bijkomende informatie": 0,
    "Verslagen (OBN, CSI en GO)": 0,
    "Opdrachten parket/onderzoeksrechter": 0,
    "Bijstandsaanvragen": 0,
    "Briefings": 0,
    "Actie-verslagen": 0,
    "Beschikbare resultaten & TAP-dossier": 0
  };
  const dossiersVanDezeEenheid = dossiersVanEenheid(eenheidKey);
  const dossiersVoorStats = dossierId ? dossiersVanDezeEenheid.filter(d => d.id === dossierId) : dossiersVanDezeEenheid;
  dossiersVoorStats.forEach(d => (d.documenten || []).forEach(doc => {
    if (doc.type === "Melding") return;
    if (doc.type === "Algemeen verslag" || doc.type === "Bijkomende informatie") tellingen["Algemene verslagen & bijkomende informatie"]++;
    else if (doc.type === "OBN-verslag" || doc.type === "CSI-verslag" || doc.type === "GO-verslag") tellingen["Verslagen (OBN, CSI en GO)"]++;
    else if (doc.type === "Opdracht") tellingen["Opdrachten parket/onderzoeksrechter"]++;
    else if (doc.type === "Bijstandsaanvraag") tellingen["Bijstandsaanvragen"]++;
    else if (doc.type === "Briefing") tellingen["Briefings"]++;
    else if (doc.type === "Actie-verslag") tellingen["Actie-verslagen"]++;
    else tellingen["Beschikbare resultaten & TAP-dossier"]++;
  }));
  return tellingen;
}
// Cirkeldiagram in platte CSS (conic-gradient, geen externe library nodig) met legende ernaast.
function donutChartHtml(title, segments){
  const totaal = segments.reduce((s, x) => s + x.value, 0);
  let acc = 0;
  const stops = segments.filter(s => s.value > 0).map(s => {
    const start = (acc / (totaal || 1)) * 360;
    acc += s.value;
    const end = (acc / (totaal || 1)) * 360;
    return `${s.color} ${start}deg ${end}deg`;
  }).join(", ");
  const legend = segments.map(s => `
    <div style="display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:8px">
      <span style="width:10px;height:10px;border-radius:3px;background:${s.color};flex:0 0 10px"></span>
      <span style="flex:1">${s.label}</span>
      <span class="muted">${s.value} &middot; ${totaal ? Math.round((s.value / totaal) * 100) : 0}%</span>
    </div>`).join("");
  return `
    <div class="card" style="margin-bottom:18px">
      <div class="section-title" style="font-size:13px;margin-bottom:14px">${title}</div>
      <div style="display:flex;align-items:center;gap:26px;flex-wrap:wrap">
        <div style="width:130px;height:130px;border-radius:50%;background:conic-gradient(${stops || "var(--border2) 0deg 360deg"});flex:0 0 130px;position:relative">
          <div style="position:absolute;inset:17px;border-radius:50%;background:var(--panel);display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:700">${totaal}</div>
        </div>
        <div style="flex:1;min-width:170px">${legend}</div>
      </div>
    </div>`;
}
// Vaste kleurenreeks voor de per-lid taartdiagrammen (los van de max. 2-3 vaste kleuren die de
// andere donut-grafieken hierboven gebruiken, want hier kunnen er makkelijk meer dan 6 leden zijn).
const LID_TAART_PALET = ["var(--gold)", "var(--blue)", "var(--purple)", "var(--red)", "var(--green)", "#e2a0a0", "#8a90a3", "#c9a4ff", "#ffd27a", "#7ad6c9", "#f29bc0", "#9fb8d9"];
// Zet dezelfde rijen/waarde-functie als barChartHtml om naar segmenten voor donutChartHtml, zodat
// per statistiek meteen zowel een staaf- als een taartdiagram getoond kan worden met dezelfde data.
function memberDonutSegments(rows, getValue){
  return rows.slice().sort((a, b) => getValue(b) - getValue(a)).map((r, i) => ({
    label: r.member.naam,
    value: getValue(r),
    color: LID_TAART_PALET[i % LID_TAART_PALET.length]
  }));
}
// Eenvoudige horizontale balkjes-grafiek in platte CSS (geen externe library nodig) &mdash; sorteert
// aflopend op waarde en toont iedereen, ook leden op 0, zodat het beeld volledig is.
function barChartHtml(title, rows, getValue){
  const sorted = rows.slice().sort((a, b) => getValue(b) - getValue(a));
  const max = Math.max(1, ...sorted.map(getValue));
  return `
    <div class="card" style="margin-bottom:18px">
      <div class="section-title" style="font-size:13px;margin-bottom:14px">${title}</div>
      ${sorted.map(r => {
        const val = getValue(r);
        const pct = Math.round((val / max) * 100);
        return `<div style="margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
            <span>${escapeHtml(r.member.naam)}</span><span class="muted">${val}</span>
          </div>
          <div style="background:var(--border2);border-radius:6px;height:8px;overflow:hidden">
            <div style="background:var(--gold);height:100%;width:${pct}%"></div>
          </div>
        </div>`;
      }).join("")}
    </div>`;
}
// Bouwt het volledige statistiekenblok voor één eenheid op (LRD of AE) &mdash; zie beheerStatistieken
// hieronder, die dit blok ofwel enkel voor de eigen eenheid, ofwel (voor de admin) voor beide
// eenheden na elkaar toont. Elk blok heeft zijn eigen "Filter op dossier"-keuze (enkel dossiers
// van die eenheid), bewaard per eenheid in view.statistiekenDossierId zodat ze elkaar niet overschrijven.
function beheerStatistiekenVoorEenheid(session, eenheidKey, titel, metDivider){
  if (!view.statistiekenDossierId || typeof view.statistiekenDossierId !== "object") view.statistiekenDossierId = {};
  const geselecteerdDossierId = view.statistiekenDossierId[eenheidKey] || "";
  const dossiersVanDezeEenheid = dossiersVanEenheid(eenheidKey);
  const gefilterdDossier = geselecteerdDossierId ? dossiersVanDezeEenheid.find(d => d.id === geselecteerdDossierId) : null;
  // Als het geselecteerde dossier intussen verwijderd is, terugvallen op "Alle dossiers".
  const actieveDossierId = gefilterdDossier ? geselecteerdDossierId : "";

  const ledenVanEenheid = zichtbareLedenVanEenheid(eenheidKey);
  const stats = computeMemberStats(actieveDossierId || undefined, eenheidKey);
  const totaalDossiers = gefilterdDossier ? 1 : dossiersVanDezeEenheid.length;
  const totaalOpen = gefilterdDossier ? (gefilterdDossier.status === "open" ? 1 : 0) : dossiersVanDezeEenheid.filter(d => d.status === "open").length;
  const dossiersVoorTotaal = gefilterdDossier ? [gefilterdDossier] : dossiersVanDezeEenheid;
  const totaalDocumenten = dossiersVoorTotaal.reduce((sum, d) => sum + (d.documenten || []).length, 0);
  const totaalActief = ledenVanEenheid.filter(m => (m.status || "Actief") === "Actief").length;

  const docKindStats = computeDocKindStats(actieveDossierId || undefined, eenheidKey);
  // Per eenheid enkel de documenttypes tonen die daar effectief kunnen voorkomen (zie
  // getAvailableDocTypes) &mdash; anders staat een blok vol met categorieën die voor die eenheid
  // altijd op 0 blijven.
  const docKindSegments = eenheidKey === "ae" ? [
    { label: "Briefings", value: docKindStats["Briefings"], color: "var(--green)" },
    { label: "Actie-verslagen", value: docKindStats["Actie-verslagen"], color: "var(--ae-blue)" },
    { label: "Opdrachten", value: docKindStats["Opdrachten parket/onderzoeksrechter"], color: "var(--gold)" }
  ] : [
    { label: "Algemene verslagen &amp; bijkomende informatie", value: docKindStats["Algemene verslagen & bijkomende informatie"], color: "var(--gold)" },
    { label: "Verslagen (OBN, CSI en GO)", value: docKindStats["Verslagen (OBN, CSI en GO)"], color: "var(--blue)" },
    { label: "Opdrachten parket/onderzoeksrechter", value: docKindStats["Opdrachten parket/onderzoeksrechter"], color: "var(--purple)" },
    { label: "Bijstandsaanvragen", value: docKindStats["Bijstandsaanvragen"], color: "var(--red)" },
    { label: "Beschikbare resultaten &amp; TAP-dossier", value: docKindStats["Beschikbare resultaten & TAP-dossier"], color: "var(--muted2)" }
  ];
  const statusCounts = { Actief: 0, Inactief: 0, Verlof: 0 };
  ledenVanEenheid.forEach(m => { const s = m.status || "Actief"; statusCounts[s] = (statusCounts[s] || 0) + 1; });
  const statusSegments = [
    { label: "Actief", value: statusCounts.Actief, color: "var(--green)" },
    { label: "Inactief", value: statusCounts.Inactief, color: "#e2a0a0" },
    { label: "Verlof", value: statusCounts.Verlof, color: "var(--blue)" }
  ];

  // Dossiers alfabetisch in de dropdown, los van hun volgorde in de lijstweergave.
  const dossierOpties = dossiersVanDezeEenheid.slice().sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
  const filterId = `statFilterDossier_${eenheidKey}`;

  const wrap = el(`<div style="${metDivider ? "margin-top:34px;padding-top:30px;border-top:1px solid var(--border)" : ""}">
    <div class="section-title" style="margin-bottom:16px">${titel}</div>
    <div class="field" style="max-width:360px;margin-bottom:16px">
      <label>Filter op dossier</label>
      <select id="${filterId}">
        <option value="">Alle dossiers</option>
        ${dossierOpties.map(d => `<option value="${d.id}" ${actieveDossierId === d.id ? "selected" : ""}>${escapeHtml(d.naam)}</option>`).join("")}
      </select>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;margin-bottom:18px">
      <div class="card" style="text-align:center">
        <div class="lbl" style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px">Dossiers</div>
        <div style="font-size:22px;font-weight:700">${totaalDossiers}</div>
        <div class="muted" style="font-size:11px">${gefilterdDossier ? (gefilterdDossier.status === "open" ? "open" : "gesloten") : totaalOpen + " open"}</div>
      </div>
      <div class="card" style="text-align:center">
        <div class="lbl" style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px">Documenten</div>
        <div style="font-size:22px;font-weight:700">${totaalDocumenten}</div>
        <div class="muted" style="font-size:11px">${gefilterdDossier ? "in " + gefilterdDossier.naam : "over alle dossiers"}</div>
      </div>
      <div class="card" style="text-align:center">
        <div class="lbl" style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px">Actieve leden</div>
        <div style="font-size:22px;font-weight:700">${totaalActief}</div>
        <div class="muted" style="font-size:11px">van ${ledenVanEenheid.length} totaal</div>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:4px">
      ${donutChartHtml("Documenten per categorie", docKindSegments)}
      ${donutChartHtml("Status leden", statusSegments)}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:4px">
      ${barChartHtml("Keer aanwezig aangeduid per lid", stats, r => r.aanwezig)}
      ${donutChartHtml("Keer aanwezig per lid", memberDonutSegments(stats, r => r.aanwezig))}
    </div>
  </div>`);
  wrap.querySelector(`#${filterId}`).addEventListener("change", (e) => {
    view.statistiekenDossierId[eenheidKey] = e.target.value || null;
    render();
  });
  return wrap;
}
function beheerStatistieken(session){
  // AE-integratie: LRD-statistieken bovenaan, AE-statistieken eronder, volledig afgeschermd per
  // eenheid &mdash; een niet-admin ziet enkel het blok van zijn eigen eenheid, de admin ziet beide.
  const wrap = el(`<div></div>`);
  // Net als bij Dossiers/Opleidingen/Ledenbeheer: niet enkel de admin kan meerdere eenheden zien,
  // ook een lid met toewijzingen in zowel Recherche als AE ziet hier beide blokken (gescheiden).
  zichtbareEenhedenVoor(session).forEach(eenheidKey => {
    wrap.appendChild(beheerStatistiekenVoorEenheid(session, eenheidKey, eenheidKey === "ae" ? "AE" : "LRD", eenheidKey === "ae"));
  });
  return wrap;
}

// Verzamelt alle foto-ID's die nog ergens in de databank gebruikt worden (over alle dossiers
// heen), zodat dit vergeleken kan worden met wat er werkelijk in de recherche_fotos-verzameling
// in Firestore staat &mdash; alles dat daar wel staat maar hier niet in voorkomt, is een weeskopie.
function alleGebruikteFotoIds(){
  const ids = new Set();
  (db.dossiers || []).forEach(d => fotoIdsVanDossier(d).forEach(id => ids.add(id)));
  // Een handleiding (zie openHandleidingEditForm) kan net als een verslag foto's per sectie
  // bevatten &mdash; die moeten hier ook meetellen als "in gebruik", anders zou de opruimfunctie
  // ze als weeskopie beschouwen en definitief verwijderen. Sinds de Quill-opmaak kan dat zowel een
  // losse bijlage (s.fotos) als een inline afbeelding middenin s.tekst zijn (zie
  // fotoRefIdsInTekst) &mdash; allebei moeten hier meetellen.
  Object.values(db.opleidingHandleidingen || {}).forEach(h => {
    (h.secties || []).forEach(s => {
      if (s.fotos) s.fotos.forEach(id => ids.add(id));
      fotoRefIdsInTekst(s.tekst).forEach(id => ids.add(id));
    });
  });
  // Profielfoto's (zie avatarHtml/openLedenProfielBewerken) gebruiken diezelfde fotos-verzameling,
  // maar stonden hier nog niet bij &mdash; zonder dit zou de opruimfunctie elke profielfoto als
  // weeskopie beschouwen en bij "Definitief verwijderen" permanent wissen, terwijl die nog gewoon
  // op een profiel staat (zie ook de migratie-fix hieronder voor reeds zo verdwenen foto's). Een
  // profielbio kan ondertussen ook een inline afbeelding bevatten.
  (db.members || []).forEach(m => { if (m.profielFoto) ids.add(m.profielFoto); fotoRefIdsInTekst(m.bio).forEach(id => ids.add(id)); });
  // Agendapunten en mededelingen zijn geen dossier-inhoud, maar hun tekst/omschrijving kan sinds
  // de Quill-opmaak evengoed een inline afbeelding bevatten.
  (db.agenda || []).forEach(a => fotoRefIdsInTekst(a.omschrijving).forEach(id => ids.add(id)));
  (db.mededelingen || []).forEach(m => fotoRefIdsInTekst(m.tekst).forEach(id => ids.add(id)));
  return ids;
}
// Beheer-tabblad (enkel admin): spoort foto's op die nog in de recherche_fotos-verzameling staan
// maar nergens meer in een dossier gebruikt worden (weeskopieën, bv. van vóór verwijderen van een
// foto ook effectief de database opruimde, of door een onderbroken verbinding) en laat ze
// definitief verwijderen.
function beheerOpslag(session){
  const wrap = el(`<div>
    <div class="card">
      <div class="section-title">Foto-opslag opruimen</div>
      <div class="muted" style="font-size:13px;margin:8px 0 16px">Als een foto, document, betrokkene, voertuig of dossier verwijderd wordt, verdwijnt de foto zelf normaal mee uit de database. Door bv. een onderbroken verbinding, of van vóór deze opruimfunctie bestond, kunnen er toch nog losse "weeskopieën" overblijven &mdash; onzichtbaar in de app, maar nog wel plaats innemend in de gratis opslaglimiet. Met onderstaande knop spoor je ze op en verwijder je ze definitief.</div>
      <button class="btn btn-gold btn-sm" id="scanOpruimBtn">Scannen op weeskopieën</button>
      <div id="opruimResultaat" style="margin-top:16px"></div>
    </div>
  </div>`);
  // De status wordt in "view" bijgehouden (niet enkel lokaal in deze DOM) omdat DB.save(db) de
  // live Firestore-sync activeert, die op zijn beurt de hele app opnieuw rendert &mdash; een puur
  // lokale DOM-aanpassing hier zou dan meteen weer overschreven worden door dat her-render.
  const resultaat = wrap.querySelector("#opruimResultaat");
  const st = view.opruimStatus;
  if (st){
    if (st.type === "bezig-scan") resultaat.innerHTML = `<div class="muted" style="font-size:13px">Bezig met scannen...</div>`;
    else if (st.type === "geen") resultaat.innerHTML = `<div class="muted" style="font-size:13px">Geen weeskopieën gevonden &mdash; de opslag is netjes.</div>`;
    else if (st.type === "gevonden") resultaat.innerHTML = `
      <div style="font-size:13px;margin-bottom:10px">${st.ids.length} weeskopie(ën) gevonden &mdash; foto's die nergens meer aan een dossier gekoppeld zijn.</div>
      <button class="btn btn-danger btn-sm" id="verwijderWezenBtn">Definitief verwijderen</button>`;
    else if (st.type === "bezig-verwijderen") resultaat.innerHTML = `<div class="muted" style="font-size:13px">Bezig met verwijderen...</div>`;
    else if (st.type === "klaar") resultaat.innerHTML = `<div class="muted" style="font-size:13px">${st.count} weeskopie(ën) verwijderd.</div>`;
    else if (st.type === "fout") resultaat.innerHTML = `<div class="muted" style="font-size:13px">${st.bericht}</div>`;
  }
  const verwijderBtn = resultaat.querySelector("#verwijderWezenBtn");
  if (verwijderBtn) verwijderBtn.addEventListener("click", () => {
    const ids = view.opruimStatus.ids;
    confirmModal(`${ids.length} weeskopie(ën) definitief verwijderen uit de database? Dit kan niet ongedaan gemaakt worden.`, () => {
      view.opruimStatus = { type: "bezig-verwijderen" };
      render();
      Promise.all(ids.map(id => fotosCollectionRef.doc(id).delete())).then(() => {
        logActiviteit(session, `${ids.length} weeskopie(ën) van foto's opgeruimd`);
        DB.save(db);
        view.opruimStatus = { type: "klaar", count: ids.length };
        render();
      }).catch(err => {
        console.error("Weeskopieën verwijderen mislukt:", err);
        view.opruimStatus = { type: "fout", bericht: "Er ging iets mis bij het verwijderen. Controleer je internetverbinding en probeer opnieuw." };
        render();
      });
    });
  });
  wrap.querySelector("#scanOpruimBtn").addEventListener("click", () => {
    if (!fotosCollectionRef){ view.opruimStatus = { type: "fout", bericht: "Geen databaseverbinding. Herlaad de pagina en probeer opnieuw." }; render(); return; }
    view.opruimStatus = { type: "bezig-scan" };
    render();
    const gebruikt = alleGebruikteFotoIds();
    fotosCollectionRef.get().then(snap => {
      const wezen = [];
      snap.forEach(docSnap => { if (!gebruikt.has(docSnap.id)) wezen.push(docSnap.id); });
      view.opruimStatus = wezen.length ? { type: "gevonden", ids: wezen } : { type: "geen" };
      render();
    }).catch(err => {
      console.error("Scannen op weeskopieën mislukt:", err);
      view.opruimStatus = { type: "fout", bericht: "Scannen mislukt. Controleer je internetverbinding en probeer opnieuw." };
      render();
    });
  });
  return wrap;
}

// Toont bewust NOOIT alle toegangscodes in één lijst/tabel — dat zou net het gat vereisen
// (een list()/query() over alle codes) dat we net gesloten hebben via de nieuwe, aparte
// toegangscodesRef/ledencodesRef-collecties (zie bovenaan dit bestand). In plaats daarvan kiest
// de kijker een lid uit de al-geladen (niet-geheime) ledenlijst, en wordt enkel de code van dát
// ene lid gericht opgevraagd via get() op een gekende sleutel.
//
// Daarnaast (enkel voor admins, zie "Code opzoeken" onderaan): een gerichte opzoeking OP EEN
// INGETYPTE CODE, bedoeld om een "weesdocument" terug te vinden &mdash; een toegangscode die ooit
// manueel of via een oudere versie van deze app werd aangemaakt en intussen niet meer de
// "officiële", in ledencodesRef bijgehouden code van dat lid is (bv. blijft iemand nog altijd
// kunnen inloggen met een code die je dacht ingetrokken te hebben). Ook dit blijft een gerichte
// get() op exact de ingetypte code &mdash; nooit een list()/query() over alle codes &mdash; dus het
// "nooit alles tonen"-principe hierboven blijft overeind: je kan enkel bevestigen of een code die
// je zelf al kent/vermoedt bestaat, niet alle bestaande codes opvragen.
function beheerCodes(session){
  const viewerIsAdmin = isAdmin(session);
  const leden = zichtbareLeden().slice().sort((a, b) => (a.volgorde ?? 0) - (b.volgorde ?? 0));
  const wrap = el(`<div>
    <div class="hint" style="margin-bottom:16px">Om een toegangscode te beschermen toont dit scherm nooit alle codes tegelijk &mdash; kies hieronder een lid om enkel diens code te bekijken of te beheren.</div>
    ${leden.length ? `<div class="field"><label>Lid</label><select id="fCodeMember">${leden.map(m => `<option value="${m.id}">${escapeHtml(m.naam)}${m.heeftCode ? " — heeft al een code" : ""}</option>`).join("")}</select></div>` : `<div class="muted">Geen leden gevonden.</div>`}
    <div id="codeBeheerResult" style="margin-top:14px"></div>
    ${viewerIsAdmin ? `
    <div style="margin-top:28px;padding-top:20px;border-top:1px solid var(--border2)">
      <div class="field">
        <label>Code opzoeken (bv. om een vermoede weescode te controleren)</label>
        <div style="display:flex;gap:8px">
          <input id="fCodeOpzoeken" placeholder="bv. TEST" maxlength="20" style="flex:1">
          <button class="btn btn-ghost btn-sm" id="codeOpzoekenBtn">Opzoeken</button>
        </div>
      </div>
      <div id="codeOpzoekenResult"></div>
    </div>
    <div style="margin-top:28px;padding-top:20px;border-top:1px solid var(--border2)">
      <div style="margin-bottom:10px">
        <strong>Volledige controle op weescodes</strong>
        <div class="hint" style="margin-top:4px">Voor een code waar je geen vermoeden van hebt: dit leest eenmalig de volledige codes-collectie in om ze te vergelijken met ieders officiële code &mdash; maar toont NOOIT een geldige/officiële code, enkel codes die daar niet (meer) mee overeenkomen.</div>
      </div>
      <button class="btn btn-ghost btn-sm" id="weescodesScanBtn">Alle weescodes opsporen</button>
      <div id="weescodesResult" style="margin-top:12px"></div>
    </div>` : ""}
  </div>`);
  if (viewerIsAdmin) wireCodeOpzoeken(wrap, session);
  if (viewerIsAdmin) wireWeescodesScan(wrap, session);
  if (!leden.length) return wrap;
  const resultEl = wrap.querySelector("#codeBeheerResult");
  const toonVoorLid = (memberId) => {
    resultEl.innerHTML = `<div class="muted" style="padding:14px 0">Laden&hellip;</div>`;
    ledencodesRef.doc(String(memberId)).get().then(snap => {
      const code = snap.exists ? snap.data().code : null;
      const m = db.members.find(x => x.id === memberId);
      const naamLid = m ? m.naam : "dit lid";
      resultEl.innerHTML = "";
      if (code){
        resultEl.appendChild(el(`
          <div class="card" style="padding:14px">
            <div style="margin-bottom:10px">Huidige code van <strong>${escapeHtml(naamLid)}</strong>:
              <code id="codeWaarde" style="filter:blur(4px);cursor:pointer;transition:filter .15s" title="Klik om te tonen">${escapeHtml(code)}</code>
            </div>
            ${viewerIsAdmin ? `<button class="btn btn-danger btn-sm" id="revokeBtn">Intrekken</button>` : `<div class="hint">Enkel admin kan codes intrekken.</div>`}
          </div>`));
        resultEl.querySelector("#codeWaarde").addEventListener("click", (e) => { e.target.style.filter = "none"; });
        if (viewerIsAdmin) resultEl.querySelector("#revokeBtn").addEventListener("click", () => {
          const batch = firebase.firestore().batch();
          batch.delete(toegangscodesRef.doc(code));
          batch.delete(ledencodesRef.doc(String(memberId)));
          batch.commit().then(() => {
            if (m) m.heeftCode = false;
            logActiviteit(session, `Toegangscode ingetrokken voor "${naamLid}"`);
            DB.save(db);
            toonVoorLid(memberId);
          }).catch(err => console.error("Intrekken toegangscode mislukt:", err));
        });
      } else {
        resultEl.innerHTML = `
          <div class="card" style="padding:14px">
            <div class="muted" style="margin-bottom:10px">${escapeHtml(naamLid)} heeft nog geen toegangscode.</div>
            ${viewerIsAdmin ? `<button class="btn btn-gold btn-sm" id="genBtn">Code genereren</button>` : `<div class="hint">Enkel admin kan codes genereren.</div>`}
          </div>`;
        if (viewerIsAdmin) resultEl.querySelector("#genBtn").addEventListener("click", () => {
          resultEl.querySelector("#genBtn").disabled = true;
          genereerUniekeToegangscodeAsync().then(nieuweCode => {
            const batch = firebase.firestore().batch();
            batch.set(toegangscodesRef.doc(nieuweCode), { memberId });
            batch.set(ledencodesRef.doc(String(memberId)), { code: nieuweCode });
            return batch.commit();
          }).then(() => {
            if (m) m.heeftCode = true;
            logActiviteit(session, `Toegangscode gegenereerd voor "${naamLid}"`);
            DB.save(db);
            toonVoorLid(memberId);
          }).catch(err => console.error("Genereren toegangscode mislukt:", err));
        });
      }
    }).catch(err => {
      console.error("Ophalen toegangscode mislukt:", err);
      resultEl.innerHTML = `<div class="muted" style="padding:14px 0">Ophalen mislukt. Probeer opnieuw.</div>`;
    });
  };
  wrap.querySelector("#fCodeMember").addEventListener("change", (e) => toonVoorLid(+e.target.value));
  toonVoorLid(leden[0].id);
  return wrap;
}
// Hoort bij beheerCodes hierboven: gerichte get() op exact de ingetypte code (nooit een list() over
// alle codes), bedoeld om een weesdocument terug te vinden &mdash; een toegangscode die nog bestaat
// in toegangscodesRef maar niet (meer) de "officiële" code van dat lid is volgens ledencodesRef (bv.
// na een manuele Firestore-wijziging, of een code die op een andere manier dan via deze app werd
// aangemaakt). Enkel voor admins; de knop/het veld staan er sowieso al enkel voor hen (zie beheerCodes).
function wireCodeOpzoeken(wrap, session){
  const input = wrap.querySelector("#fCodeOpzoeken");
  const btn = wrap.querySelector("#codeOpzoekenBtn");
  const resultEl = wrap.querySelector("#codeOpzoekenResult");
  const zoekOp = () => {
    const code = input.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!code){ resultEl.innerHTML = ""; return; }
    btn.disabled = true;
    resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Zoeken&hellip;</div>`;
    toegangscodesRef.doc(code).get().then(snap => {
      btn.disabled = false;
      if (!snap.exists){
        resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Deze code bestaat niet (meer).</div>`;
        return;
      }
      const memberId = snap.data().memberId;
      const m = db.members.find(x => x.id === memberId);
      const naamLid = m ? m.naam : null;
      ledencodesRef.doc(String(memberId)).get().then(ledSnap => {
        const officieleCode = ledSnap.exists ? ledSnap.data().code : null;
        const isOfficieel = officieleCode === code;
        resultEl.innerHTML = "";
        resultEl.appendChild(el(`
          <div class="card" style="padding:14px">
            <div style="margin-bottom:10px">Code <strong>${escapeHtml(code)}</strong> hoort bij
              ${naamLid ? `<strong>${escapeHtml(naamLid)}</strong>` : `een lid dat niet meer bestaat`}${
                isOfficieel
                  ? " — dit is diens huidige, officiële code."
                  : " — <strong>dit is GEEN officiële code meer</strong> (een los weesdocument, naast een eventuele echte code van dit lid)."
              }
            </div>
            <button class="btn btn-danger btn-sm" id="codeOpzoekenIntrekBtn">Intrekken</button>
          </div>`));
        resultEl.querySelector("#codeOpzoekenIntrekBtn").addEventListener("click", () => {
          resultEl.querySelector("#codeOpzoekenIntrekBtn").disabled = true;
          const batch = firebase.firestore().batch();
          batch.delete(toegangscodesRef.doc(code));
          if (isOfficieel) batch.delete(ledencodesRef.doc(String(memberId)));
          batch.commit().then(() => {
            if (isOfficieel && m) m.heeftCode = false;
            logActiviteit(session, `Toegangscode "${code}" ingetrokken${naamLid ? ` (${naamLid}${isOfficieel ? "" : ", weesdocument"})` : " (weesdocument, lid niet meer gevonden)"}`);
            DB.save(db);
            resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Ingetrokken.</div>`;
          }).catch(err => {
            console.error("Intrekken (opzoeken) mislukt:", err);
            resultEl.querySelector("#codeOpzoekenIntrekBtn").disabled = false;
          });
        });
      }).catch(err => {
        console.error("Controleren officiële code mislukt:", err);
        resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Opzoeken mislukt. Probeer opnieuw.</div>`;
      });
    }).catch(err => {
      btn.disabled = false;
      console.error("Opzoeken toegangscode mislukt:", err);
      resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Opzoeken mislukt. Probeer opnieuw.</div>`;
    });
  };
  btn.addEventListener("click", zoekOp);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") zoekOp(); });
}
// Hoort bij beheerCodes/wireCodeOpzoeken hierboven: in tegenstelling tot die twee (telkens een
// gerichte get() op een gekende sleutel) leest dit WEL de volledige toegangscodesRef- én
// ledencodesRef-collecties in &mdash; nodig om een code op te sporen waar je zelf geen vermoeden van
// hebt. Om het "nooit alle codes tonen"-principe toch zoveel mogelijk te respecteren, wordt hier
// nergens een geldige/officiële code getoond: elk document uit toegangscodesRef wordt enkel
// vergeleken met de officiële code van dat lid (uit ledencodesRef) en meteen weer weggegooid zodra
// die overeenkomt &mdash; enkel een mismatch (de code zelf dus) komt effectief op het scherm.
function wireWeescodesScan(wrap, session){
  const btn = wrap.querySelector("#weescodesScanBtn");
  const resultEl = wrap.querySelector("#weescodesResult");
  btn.addEventListener("click", () => {
    btn.disabled = true;
    resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Bezig met controleren (dit kan even duren)&hellip;</div>`;
    Promise.all([toegangscodesRef.get(), ledencodesRef.get()]).then(([codesSnap, ledenCodesSnap]) => {
      btn.disabled = false;
      const officieleCodePerLid = {};
      ledenCodesSnap.forEach(doc => { officieleCodePerLid[doc.id] = doc.data().code; });
      const weesCodes = [];
      codesSnap.forEach(doc => {
        const code = doc.id;
        const memberId = doc.data().memberId;
        if (officieleCodePerLid[String(memberId)] !== code) weesCodes.push({ code, memberId });
      });
      resultEl.innerHTML = "";
      if (!weesCodes.length){
        resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Geen weescodes gevonden &mdash; alles klopt.</div>`;
        return;
      }
      resultEl.appendChild(el(`<div class="hint" style="margin-bottom:8px">${weesCodes.length} weescode(s) gevonden:</div>`));
      weesCodes.forEach(({ code, memberId }) => {
        const m = db.members.find(x => x.id === memberId);
        const naamLid = m ? m.naam : "een lid dat niet meer bestaat";
        const row = el(`
          <div class="card" style="padding:12px 14px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>Hoort bij <strong>${escapeHtml(naamLid)}</strong>: <code style="filter:blur(4px);cursor:pointer;transition:filter .15s" title="Klik om te tonen">${escapeHtml(code)}</code></div>
            <button class="btn btn-danger btn-sm">Intrekken</button>
          </div>`);
        row.querySelector("code").addEventListener("click", (e) => { e.target.style.filter = "none"; });
        row.querySelector("button").addEventListener("click", () => {
          row.querySelector("button").disabled = true;
          toegangscodesRef.doc(code).delete().then(() => {
            logActiviteit(session, `Weescode "${code}" ingetrokken (opsporing)${m ? ` (${naamLid})` : ""}`);
            DB.save(db);
            row.remove();
          }).catch(err => {
            console.error("Intrekken weescode mislukt:", err);
            row.querySelector("button").disabled = false;
          });
        });
        resultEl.appendChild(row);
      });
    }).catch(err => {
      btn.disabled = false;
      console.error("Opsporen weescodes mislukt:", err);
      resultEl.innerHTML = `<div class="muted" style="padding:10px 0">Controleren mislukt. Probeer opnieuw.</div>`;
    });
  });
}

/* ============================================================
   MASTER RENDER
   ============================================================ */
function render(){
  const navlinks = document.getElementById("navlinks");
  const app = document.getElementById("app");

  if (dbFout){
    navlinks.innerHTML = "";
    app.innerHTML = `<div style="padding:80px 20px;text-align:center" class="muted">Geen verbinding met de database.<br>Controleer je internetverbinding &mdash; dit herstelt automatisch zodra de verbinding terugkeert.</div>`;
    return;
  }
  if (!dbReady){
    navlinks.innerHTML = "";
    app.innerHTML = `<div style="padding:80px 20px;text-align:center" class="muted">Bezig met laden...</div>`;
    return;
  }

  // guard: if logged-out user is on a tab that requires login, send home
  const session = getSession();
  zorgVoorOnlinePresence(session);
  const protectedTabs = ["home", "dossiers", "agenda", "opleidingen", "beheer", "meldingen"];
  if (!session && protectedTabs.includes(view.tab)) view.tab = "overons";
  if (session && !magBeheerZien(session) && view.tab === "beheer") view.tab = "dossiers";
  if (session && !eenhedenVan(session).includes("ae") && view.tab === "meldingen") view.tab = "dossiers";

  // Diepe link (bv. vanuit een Discord-melding) meteen afhandelen zodra db en sessie klaarstaan;
  // zonder sessie eerst de aanmeldmodal tonen (enkel als die nog niet al openstaat, anders zou elke
  // her-render tijdens het typen van de toegangscode het veld resetten).
  if (pendingDeepLink){
    if (session){
      pasPendingDeepLinkToe(session);
      return;
    } else if (!document.getElementById("modal-root").hasChildNodes()){
      openLoginModal();
    }
  }

  renderNav();
  renderApp();
}

render();
startDbSyncMetAuth();
wireFotoRefHydratatie();
// Vangt meteen een tab die al een tijdje in een inactieve achtergrond-subtab openstond (dus geen
// visibilitychange zou triggeren vóór de eerste opslag) — zie APP_BUILD hierboven.
controleerAppVersie();

// Hamburgermenu-knop (#navToggle, zie index.html) staat buiten #navlinks, dat renderNav() telkens
// volledig vervangt — dus hier éénmalig bedraad in plaats van in renderNav zelf.
const navToggleBtn = document.getElementById("navToggle");
if (navToggleBtn) navToggleBtn.addEventListener("click", () => document.getElementById("topnav").classList.toggle("nav-open"));
