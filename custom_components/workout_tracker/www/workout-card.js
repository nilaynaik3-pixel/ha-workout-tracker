/*
 * Workout Tracker cards and sidebar page.
 *
 * Works with either back end:
 *  - the Workout Tracker integration: data is streamed over the websocket
 *    (workout_tracker/subscribe) and actions call workout_tracker.* services;
 *  - the earlier Pyscript setup: data comes from pyscript.workout_* entities
 *    and actions call pyscript.workout_* services.
 * No dependencies.
 *
 *   type: custom:workout-card
 */

const FONT_URL =
  "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600&display=swap";

const ACTIONS = {
  increase: { cls: "up", verb: (w) => L("Go up to {w} kg", { w }) },
  hold: { cls: "stay", verb: (w) => L("Stay at {w} kg", { w }) },
  reduce: { cls: "down", verb: (w) => L("Drop to {w} kg", { w }) },
  start: { cls: "new", verb: (w) => (w ? L("Start around {w} kg", { w }) : L("Find your weight")) },
};
const RPES = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10];
const WT_VERSION = "1.8.1";
const REST_CHOICES = [30, 45, 60, 90, 120, 150, 180, 240, 300];
/** "1:30", "90" or "1.5m" -> seconds (null if it can't be read). */
function parseRest(v) {
  const t = String(v || "").trim().replace(",", ".");
  let m = t.match(/^(\d{1,2}):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(\d+(?:\.\d+)?)\s*m(in)?$/i);
  if (m) return Math.round(Number(m[1]) * 60);
  m = t.match(/^(\d+)\s*s?$/i);
  return m ? Number(m[1]) : null;
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** A number for display (decimal comma in Dutch; every input also accepts a comma). */
const num = (x) => {
  if (x === null || x === undefined || x === "") return "";
  const t = String(Math.round(Number(x) * 100) / 100);
  return typeof WT_LANG !== "undefined" && WT_LANG.get() === "nl" ? t.replace(".", ",") : t;
};
const title = (s) => String(s || "").replace(/^./, (c) => c.toUpperCase());

const mmss = (secs) => {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// ---------------------------------------------------------------- exercise library
// free-exercise-db (public domain), shipped with the integration.
const demoSrc = (id, frame) => `/workout_tracker/demo/${encodeURIComponent(id)}/${frame}.webp`;
const SYNONYMS = {
  machine: /machine|leverage|lever|smith/, db: /dumbbell/, bb: /barbell/, ez: /e-z|ez/,
  pulldown: /pulldown|pull-down/, pushdown: /pushdown|push-down/, curl: /curl/, raise: /raise/,
};
const LIB = {
  list: null,
  byId: null,
  promise: null,
  load() {
    if (!this.promise) {
      this.promise = fetch(`/workout_tracker/static/library.json?v=${WT_VERSION}`)
        .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then((list) => { this.list = list; this.byId = new Map(list.map((x) => [x.id, x])); return list; })
        .catch((err) => { this.promise = null; throw err; });
    }
    return this.promise;
  },
  /** Best matches for a search: all words first, then most words; strength work before stretches. */
  search(q, group, limit = 40) {
    if (!this.list) return [];
    const words = String(q || "").toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
    const out = [];
    for (const x of this.list) {
      if (group && x.g !== group) continue;
      const name = x.n.toLowerCase();
      const hay = `${name} ${x.e}`;
      let hit = 0;
      for (const w of words) if (hay.includes(w) || (SYNONYMS[w] && SYNONYMS[w].test(hay))) hit++;
      if (words.length && !hit) continue;
      if (words.length > 2 && hit < words.length - 1) continue;
      const kind = x.c === "strength" || x.c === "powerlifting" ? 0 : x.c === "stretching" ? 2 : 1;
      const starts = words.length && name.startsWith(words[0]) ? 0 : 1;
      out.push([words.length - hit, kind, starts, name, x]);
    }
    out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] < b[3] ? -1 : 1));
    return out.slice(0, limit).map((r) => r[4]);
  },
};

/** Two pictures shown in turn: start and end of the movement. */
function demoAnim(id, cls = "") {
  const phase = Date.now() % 2000;   // keep the rhythm steady across re-renders
  return `<div class="anim ${cls}" style="--ph:-${phase}ms">
    <img src="${demoSrc(id, 0)}" alt="" loading="lazy" decoding="async">
    <img src="${demoSrc(id, 1)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">
  </div>`;
}

// ---------------------------------------------------------------- language
/** English or Dutch: Home Assistant's language for this user, unless picked on the page. */
const WT_LANG = {
  pick: (() => { try { return localStorage.getItem("workout-tracker-lang") || "auto"; } catch (e) { return "auto"; } })(),
  ha: "en",
  get() { return this.pick === "auto" ? (String(this.ha || "").toLowerCase().startsWith("nl") ? "nl" : "en") : this.pick; },
  set(v) {
    this.pick = v;
    try { localStorage.setItem("workout-tracker-lang", v); } catch (e) { /* storage blocked */ }
  },
};
/** Translate an English text ({name} placeholders filled from `v`). */
function L(text, v) {
  let t = text;
  if (WT_LANG.get() === "nl" && text) {
    if (NL[text]) t = NL[text];
    else {
      const hit = NL_RX.find(([re]) => re.test(text));
      if (hit) t = text.replace(hit[0], hit[1]);
    }
  }
  if (v) t = t.replace(/\{(\w+)\}/g, (m, k) => (v[k] ?? m));
  return t;
}
const nl = () => WT_LANG.get() === "nl";
// Dutch texts, keyed by the English.
const NL = {
  "Go up to {w} kg": "Ga naar {w} kg",
  "Stay at {w} kg": "Blijf op {w} kg",
  "Drop to {w} kg": "Zak naar {w} kg",
  "Start around {w} kg": "Begin rond {w} kg",
  "Find your weight": "Zoek je gewicht",
  "{g} trained yesterday: muscles need about 48 hours to recover.": "{g} gisteren getraind: spieren hebben zo'n 48 uur nodig om te herstellen.",
  "{big} yesterday also worked your {small}: they may still be tired.": "{big} gisteren heeft ook je {small} getraind: die kunnen nog moe zijn.",
  "{small} trained yesterday help with {big}: expect a bit less strength.": "{small} gisteren getraind helpen bij {big}: reken op iets minder kracht.",
  "That's a lot for one session: the last groups will get less effort. Two or three groups works best.": "Dat is veel voor \u00e9\u00e9n training: de laatste groepen krijgen minder energie. Twee of drie groepen werkt het best.",
  "Legs and back both load your lower back: keep the heaviest lifts for one of them.": "Benen en rug belasten allebei je onderrug: houd de zwaarste oefeningen voor \u00e9\u00e9n van de twee.",
  "Everything here is rested.": "Alles hier is uitgerust.",
  "{v}% incline": "{v}% helling",
  "level {v}": "niveau {v}",
  "Logged {m} min {a}": "{m} min {a} opgeslagen",
  "Couldn't log it: {e}": "Opslaan lukte niet: {e}",
  "Delete this cardio session?": "Deze cardiotraining verwijderen?",
  "Couldn't log the set: {e}": "Set opslaan lukte niet: {e}",
  "End this gym visit now?": "Dit sportschoolbezoek nu be\u00ebindigen?",
  "Type a name first.": "Typ eerst een naam.",
  "Added {name}.": "{name} toegevoegd.",
  "Remove the demo from {ex}?": "Demo bij {ex} verwijderen?",
  "Hide {ex}? Its history is kept, and adding it again with the same name brings it back.": "{ex} verbergen? De geschiedenis blijft bewaard, en met dezelfde naam opnieuw toevoegen haalt hem terug.",
  "Loading\u2026": "Laden\u2026",
  "Pick an exercise to start logging.": "Kies een oefening om te beginnen.",
  "Rest over": "Rust voorbij",
  "Rest over: time for the next set": "Rust voorbij: tijd voor de volgende set",
  "Rest after {ex}": "Rust na {ex}",
  "Rest": "Rust",
  "Skip": "Overslaan",
  "Rest between sets": "Rust tussen sets",
  "Off": "Uit",
  "Phone alert when rest is over": "Melding op je telefoon als de rust voorbij is",
  "Start a rest now": "Nu een rustpauze starten",
  "Rest timer: {t} after each set": "Rusttimer: {t} na elke set",
  "Rest timer: off": "Rusttimer: uit",
  "Add a demo picture": "Demofoto toevoegen",
  "Hide how to do it": "Uitleg verbergen",
  "Show how to do it": "Laat zien hoe het moet",
  "also {m}": "ook {m}",
  "Loading the instructions\u2026": "Uitleg laden\u2026",
  "Pick a different demo": "Andere demo kiezen",
  "Remove": "Verwijderen",
  "Close": "Sluiten",
  "Demo for {ex}": "Demo voor {ex}",
  "Find an exercise in the library": "Zoek een oefening in de bibliotheek",
  "Search {n} exercises, e.g. cable fly": "Zoek in {n} oefeningen, bijv. cable fly",
  "All": "Alle",
  "Couldn't load the library ({e}).": "Bibliotheek laden lukte niet ({e}).",
  "Cancel": "Annuleren",
  "Nothing found. Try fewer words, or All groups.": "Niets gevonden. Probeer minder woorden, of Alle groepen.",
  "Nothing found. Try fewer words.": "Niets gevonden. Probeer minder woorden.",
  "today": "vandaag",
  "new": "nieuw",
  "{n}d": "{n}d",
  "Due today": "Vandaag aan de beurt",
  "Cardio": "Cardio",
  "{m} min wk": "{m} min/wk",
  "none yet": "nog niets",
  "{plan} \u00b7 today: {day}": "{plan} \u00b7 vandaag: {day}",
  "{plan} \u00b7 today's suggestion": "{plan} \u00b7 voorstel voor vandaag",
  "Change plan": "Plan wijzigen",
  "Then": "Daarna",
  "Back to today's plan": "Terug naar het plan van vandaag",
  "fits your {n} days": "past bij je {n} dagen",
  "rest": "rust",
  "Training plan": "Trainingsplan",
  "The plan rolls on: whenever you go, the next day in line is up. Skip a day and nothing is lost.": "Het plan rolt door: wanneer je ook gaat, de volgende dag is aan de beurt. Een dag overslaan is geen probleem.",
  "Goal": "Doel",
  "Use this plan": "Dit plan gebruiken",
  "At the gym since {t}": "In de sportschool sinds {t}",
  "End visit": "Bezoek be\u00ebindigen",
  "Not at the gym": "Niet in de sportschool",
  "Gym time not tracked by location": "Sportschooltijd niet bijgehouden via locatie",
  "Start a visit": "Bezoek starten",
  "Exercises": "Oefeningen",
  "No exercises in these groups yet. Add one under Manage exercises.": "Nog geen oefeningen in deze groepen. Voeg er een toe onder Oefeningen beheren.",
  "Warm-up: {r} reps \u00d7 {w} kg": "Warming-up: {r} herh. \u00d7 {w} kg",
  "{r} reps \u00d7 {w} kg": "{r} herh. \u00d7 {w} kg",
  "Set {n} to do": "Set {n} nog te doen",
  "New record": "Nieuw record",
  "reps": "herh.",
  "was {v}": "was {v}",
  "Nice": "Top",
  "Seat height, grip, which machine\u2026": "Zithoogte, grip, welk apparaat\u2026",
  "Save note": "Notitie opslaan",
  "Edit note": "Notitie bewerken",
  "Add a note (seat height, grip\u2026)": "Notitie toevoegen (zithoogte, grip\u2026)",
  "Logging for {d}": "Opslaan voor {d}",
  "Sets you log now are saved to that day.": "Sets die je nu opslaat komen op die dag.",
  "Back to today": "Terug naar vandaag",
  "for {n} reps": "voor {n} herh.",
  "Less weight": "Minder gewicht",
  "Weight in kg": "Gewicht in kg",
  "kg \u00b7 bodyweight": "kg \u00b7 lichaamsgewicht",
  "More weight": "Meer gewicht",
  "Fewer reps": "Minder herhalingen",
  "Reps": "Herhalingen",
  "More reps": "Meer herhalingen",
  "Warm-up set": "Warming-upset",
  "Not counted in advice, records or set totals": "Telt niet mee voor advies, records of aantal sets",
  "How hard was it (RPE)": "Hoe zwaar was het (RPE)",
  "How hard?": "Hoe zwaar?",
  "Log warm-up": "Warming-up opslaan",
  "Log set {n}": "Set {n} opslaan",
  "Undo last set": "Laatste set ongedaan maken",
  "Less": "Minder",
  "More": "Meer",
  "% incline": "% helling",
  "level": "niveau",
  "Last time": "Vorige keer",
  "First time": "Eerste keer",
  "Log how long you did it; distance and the rest are optional.": "Vul in hoe lang je het deed; afstand en de rest zijn optioneel.",
  "Minutes": "Minuten",
  "Distance": "Afstand",
  "Fewer details": "Minder details",
  "Calories and heart rate": "Calorie\u00ebn en hartslag",
  "Calories": "Calorie\u00ebn",
  "kcal": "kcal",
  "Average heart rate": "Gemiddelde hartslag",
  "bpm": "spm",
  "Log {m} min": "{m} min opslaan",
  "of {t} min cardio this week": "van {t} min cardio deze week",
  "Delete": "Verwijderen",
  "No history yet for {ex}. Your first logged session sets the baseline.": "Nog geen geschiedenis voor {ex}. Je eerste training is het startpunt.",
  "Estimated max over the last {n} sessions": "Geschat maximum over de laatste {n} trainingen",
  "{p}% vs last session": "{p}% t.o.v. vorige keer",
  "estimated max": "geschat maximum",
  "Demo from the library": "Demo uit de bibliotheek",
  "Manage exercises": "Oefeningen beheren",
  "Search the exercise library": "Zoek in de oefeningenbibliotheek",
  "Name": "Naam",
  "e.g. Cable fly": "bijv. Cable fly",
  "Muscle group": "Spiergroep",
  "Weight step": "Gewichtsstap",
  "Add exercise": "Oefening toevoegen",
  "Hide {ex} from the lists": "{ex} verbergen in de lijsten",
  "No stats yet": "Nog geen statistieken",
  "Couldn't open this day: {e}": "Deze dag openen lukte niet: {e}",
  "Couldn't save: {e}": "Opslaan lukte niet: {e}",
  "Weight must be 0 or more and reps at least 1.": "Gewicht moet 0 of meer zijn en herhalingen minstens 1.",
  "Saved": "Opgeslagen",
  "Added a set of {ex}": "Set {ex} toegevoegd",
  "Set removed": "Set verwijderd",
  "Remove?": "Verwijderen?",
  "Removed": "Verwijderd",
  "Marked as working set": "Gemarkeerd als werkset",
  "Marked as warm-up": "Gemarkeerd als warming-up",
  "Enter a number first.": "Vul eerst een getal in.",
  "{n} sets: {g}": "{n} sets: {g}",
  "{m} min cardio": "{m} min cardio",
  "rest day": "rustdag",
  "Calendar": "Kalender",
  "Previous month": "Vorige maand",
  "Next month": "Volgende maand",
  "No workouts logged this month. Tap a day to add one.": "Deze maand nog geen trainingen. Tik op een dag om er een toe te voegen.",
  "Set": "Set",
  "Weight": "Gewicht",
  "Type": "Soort",
  "Set {n} weight in kg": "Set {n} gewicht in kg",
  "Set {n} reps": "Set {n} herhalingen",
  "Set {n} RPE": "Set {n} RPE",
  "Remove set {n}": "Set {n} verwijderen",
  "at the gym {a}\u2013{b} ({m} min)": "in de sportschool {a}\u2013{b} ({m} min)",
  "at the gym since {t}": "in de sportschool sinds {t}",
  "Changes save when you leave a field; W marks a warm-up.": "Wijzigingen worden opgeslagen als je een veld verlaat; W markeert een warming-up.",
  "Cardio only. Add exercises below if you also lifted.": "Alleen cardio. Voeg hieronder oefeningen toe als je ook kracht hebt getraind.",
  "Nothing logged on this day. Add the exercises you did below.": "Niets opgeslagen op deze dag. Voeg hieronder de oefeningen toe die je deed.",
  "Add an exercise": "Oefening toevoegen",
  "Choose\u2026": "Kies\u2026",
  "Time in the gym": "Tijd in de sportschool",
  "Nothing yet. It fills in from gym arrivals and departures, or from when you log your first and last set.": "Nog niets. Dit vult zich met aankomst en vertrek bij de sportschool, of met je eerste en laatste set.",
  "{t} estimated from logged sets": "{t} geschat uit opgeslagen sets",
  "Week of {d}": "Week van {d}",
  "No gym time": "Geen sportschooltijd",
  "This week": "Deze week",
  "so far this week": "tot nu toe deze week",
  "About {t} per visit.": "Zo'n {t} per bezoek.",
  "This week: {t}.": "Deze week: {t}.",
  "Hours in the gym per week": "Uren in de sportschool per week",
  "Nothing yet. Turn on Cardio on the Workout tab to log treadmill, bike, rower and more.": "Nog niets. Zet Cardio aan op het tabblad Training om loopband, fiets, roeier en meer op te slaan.",
  "{n} sessions": "{n} trainingen",
  "No cardio": "Geen cardio",
  "{t} min goal": "doel {t} min",
  "{s} s/km faster": "{s} s/km sneller",
  "{s} s/km slower": "{s} s/km langzamer",
  "{n} times": "{n} keer",
  "last {d}": "laatst {d}",
  "this week, goal {t}": "deze week, doel {t}",
  "About {m} min a week on average.": "Gemiddeld zo'n {m} min per week.",
  "Minutes of cardio per week": "Minuten cardio per week",
  "Body weight over time": "Lichaamsgewicht door de tijd",
  "BMI over time": "BMI door de tijd",
  "{c} since {d}": "{c} sinds {d}",
  "Height": "Lengte",
  "Change": "Wijzigen",
  "Add your height (Measurement \u2192 Height) to see your BMI.": "Vul je lengte in (Meting \u2192 Lengte) om je BMI te zien.",
  "Remove {m} on {d}": "{m} van {d} verwijderen",
  "Body": "Lichaam",
  "Log your body weight and measurements to see how they change alongside your lifts.": "Houd je gewicht en maten bij om te zien hoe ze veranderen naast je kracht.",
  "Measurement": "Meting",
  "Today's value": "Waarde van vandaag",
  "Save": "Opslaan",
  "Recent entries": "Recente metingen",
  "All sets": "Alle sets",
  "Body measurements": "Lichaamsmaten",
  "Gym visits": "Sportschoolbezoeken",
  "Export": "Exporteren",
  "Exporting\u2026": "Exporteren\u2026",
  "Export again": "Opnieuw exporteren",
  "Export to CSV": "Exporteren naar CSV",
  "CSV files you can open in Excel, Numbers or Google Sheets.": "CSV-bestanden die je opent in Excel, Numbers of Google Sheets.",
  "Last export {t}.": "Laatste export {t}.",
  "{n} rows": "{n} regels",
  "Coming up": "Komt nog",
  "Rest day": "Rustdag",
  "of {t} workouts this week": "van {t} trainingen deze week",
  "{n} to go": "nog {n}",
  "Weekly target reached": "Weekdoel gehaald",
  "{n} workouts logged in total": "{n} trainingen in totaal",
  "Weight progression": "Gewichtsverloop",
  "Log a few sessions and your progression shows up here.": "Sla een paar trainingen op en je vooruitgang verschijnt hier.",
  "All groups": "Alle groepen",
  "Exercise": "Oefening",
  "All exercises (compare)": "Alle oefeningen (vergelijken)",
  "Reps (bodyweight)": "Herhalingen (lichaamsgewicht)",
  "Working weight": "Werkgewicht",
  "Estimated max": "Geschat maximum",
  "Top set {w} kg \u00d7 {r}, {n} sets": "Topset {w} kg \u00d7 {r}, {n} sets",
  "One session so far": "Tot nu toe \u00e9\u00e9n training",
  "{what} unchanged over {n} sessions": "{what} gelijk over {n} trainingen",
  "Show the numbers": "Toon de cijfers",
  "Session": "Training",
  "Top set": "Topset",
  "Sets": "Sets",
  "Est. max": "Gesch. max",
  "No sessions yet in this group.": "Nog geen trainingen in deze groep.",
  "Show {ex} on its own": "Alleen {ex} tonen",
  "all groups": "alle groepen",
  "Showing your {n} most-trained exercises; pick a muscle group to see the rest.": "Je {n} meest getrainde oefeningen; kies een spiergroep voor de rest.",
  "Change in estimated max since each exercise's first session ({g}). Tap a name to see it on its own.": "Verandering in geschat maximum sinds de eerste training per oefening ({g}). Tik op een naam om die apart te zien.",
  "Progression of {n} exercises in {g}": "Verloop van {n} oefeningen in {g}",
  "First": "Eerste",
  "Latest": "Laatste",
  "Sets per week": "Sets per week",
  "About {n} sets in an active week": "Zo'n {n} sets in een actieve week",
  "No sets logged in the last 12 weeks": "Geen sets in de afgelopen 12 weken",
  "Sets per week for the last {n} weeks": "Sets per week over de afgelopen {n} weken",
  "Fewer sets": "Minder sets",
  "Consistency": "Regelmaat",
  "{n} training days in the last {w} weeks": "{n} trainingsdagen in de afgelopen {w} weken",
  "Training calendar, {n} training days": "Trainingskalender, {n} trainingsdagen",
  "not yet": "nog niet",
  "yesterday": "gisteren",
  "{n} days ago": "{n} dagen geleden",
  "{n} sets in the last 4 weeks": "{n} sets in de afgelopen 4 weken",
  "Last trained {w}": "Laatst getraind {w}",
  "Muscle balance": "Spierbalans",
  "Sets in the last 4 weeks, and when you last trained each group": "Sets in de afgelopen 4 weken, en wanneer je elke groep laatst trainde",
  "Personal bests": "Persoonlijke records",
  "Your heaviest lifts will collect here.": "Je zwaarste gewichten verschijnen hier.",
  "Heaviest working weight per exercise, most recent first": "Zwaarste werkgewicht per oefening, nieuwste eerst",
  "New": "Nieuw",
  "As needed": "Wanneer nodig",
  "Add a time": "Tijd toevoegen",
  "at {t}": "om {t}",
  "and": "en",
  "Every {n} days": "Elke {n} dagen",
  "Every day": "Elke dag",
  "Pick at least one day": "Kies minstens \u00e9\u00e9n dag",
  "weekdays": "werkdagen",
  "until {d}": "tot {d}",
  "Saved.": "Opgeslagen.",
  "Logged {m}.": "{m} opgeslagen.",
  "it": "het",
  "Delete {m}? Its history is kept.": "{m} verwijderen? De geschiedenis blijft bewaard.",
  "Give it a name.": "Geef het een naam.",
  "Saved {m}.": "{m} opgeslagen.",
  "Dismiss": "Sluiten",
  "Today": "Vandaag",
  "Yesterday": "Gisteren",
  "Taken": "Ingenomen",
  "Skipped": "Overgeslagen",
  "at": "om",
  "Taken at": "Ingenomen om",
  "Clear": "Wissen",
  "Edit": "Bewerken",
  "Missed": "Gemist",
  "No Echo found, so reminders go to your phone only.": "Geen Echo gevonden, dus herinneringen gaan alleen naar je telefoon.",
  "Reminders go to your phone{p}, and to the Echo in the house personality when you're home.": "Herinneringen gaan naar je telefoon{p}, en naar de Echo in de stijl van het huis als je thuis bent.",
  "Reminders go to your phone{p}, and to the Echo when you're home.": "Herinneringen gaan naar je telefoon{p}, en naar de Echo als je thuis bent.",
  " (no phone found)": " (geen telefoon gevonden)",
  "Previous day": "Vorige dag",
  "Next day": "Volgende dag",
  "Doses taken of all scheduled doses, last 30 days": "Ingenomen van alle geplande doses, afgelopen 30 dagen",
  "{p}% taken \u00b7 30 days": "{p}% ingenomen \u00b7 30 dagen",
  "Nothing scheduled today.": "Vandaag niets gepland.",
  "Nothing scheduled that day.": "Die dag niets gepland.",
  "No medicines yet. Add your first one.": "Nog geen medicijnen. Voeg je eerste toe.",
  "Today at": "Vandaag om",
  "Took one": "E\u00e9n genomen",
  "Tap Taken to mark a past dose; Edit to change the time.": "Tik op Ingenomen om een eerdere dosis te markeren; Bewerken om de tijd te wijzigen.",
  "Last 14 days": "Afgelopen 14 dagen",
  "{a} of {b} taken": "{a} van {b} ingenomen",
  "nothing scheduled": "niets gepland",
  "Supplement": "Supplement",
  "Medication": "Medicijn",
  "Paused": "Gepauzeerd",
  "phone only": "alleen telefoon",
  "Edit medicine & schedule": "Medicijn & schema bewerken",
  "Resume": "Hervatten",
  "Pause": "Pauzeren",
  "Medicines & supplements": "Medicijnen & supplementen",
  "Add": "Toevoegen",
  "Add a medicine or supplement, pick when you take it, and you'll get reminders.": "Voeg een medicijn of supplement toe, kies wanneer je het neemt, en je krijgt herinneringen.",
  "taken": "ingenomen",
  "partly": "deels",
  "missed": "gemist",
  "skipped": "overgeslagen",
  "Edit {m}": "{m} bewerken",
  "Add a medicine or supplement": "Medicijn of supplement toevoegen",
  "e.g. Vitamin D": "bijv. Vitamine D",
  "Dose": "Dosis",
  "1 tablet, 500 mg": "1 tablet, 500 mg",
  "Note": "Notitie",
  "with food": "bij het eten",
  "Repeat": "Herhalen",
  "Daily": "Dagelijks",
  "Weekly": "Wekelijks",
  "No reminders. Log a dose from Today when you take one.": "Geen herinneringen. Sla een dosis op bij Vandaag als je er een neemt.",
  "Every": "Elke",
  "day(s)": "dag(en)",
  "week(s)": "week/weken",
  "Weekdays": "Weekdagen",
  "Times a day": "Keer per dag",
  "Once": "E\u00e9n keer",
  "Twice": "Twee keer",
  "At": "Om",
  "Time {n}": "Tijd {n}",
  "Remove this time": "Deze tijd verwijderen",
  "Starts": "Begint",
  "Ends": "Eindigt",
  "Never": "Nooit",
  "On a date": "Op een datum",
  "Last day": "Laatste dag",
  "Also say it on the Echo when I'm home": "Ook omroepen op de Echo als ik thuis ben",
  "Recent doses": "Recente doses",
  "{t} dose": "dosis van {t}",
  "Workout tracker": "Trainingslogboek",
  "Workout": "Training",
  "Overview": "Overzicht",
  "Meds": "Medicijnen",
  "Language": "Taal",
  "Automatic": "Automatisch",
  "Whose workouts": "Wiens trainingen",
  "you": "jij",
  "Logged warm-up {r} \u00d7 {w} kg": "Warming-up {r} \u00d7 {w} kg opgeslagen",
  "Logged {r} \u00d7 {w} kg": "{r} \u00d7 {w} kg opgeslagen",
  "Use RPE {r} for today's sets without one": "RPE {r} gebruiken voor sets van vandaag zonder RPE",
  "Use RPE {r} for all of today's sets": "RPE {r} gebruiken voor alle sets van vandaag",
  "1 workout and {s} sets this month. Tap a day to see or change it.": "1 training en {s} sets deze maand. Tik op een dag om die te bekijken of te wijzigen.",
  "{n} workouts and {s} sets this month. Tap a day to see or change it.": "{n} trainingen en {s} sets deze maand. Tik op een dag om die te bekijken of te wijzigen.",
  "1 working set": "1 werkset",
  "{n} working sets": "{n} werksets",
  "1 warm-up": "1 warming-up",
  "{n} warm-ups": "{n} warming-ups",
  "{t} over 1 visit": "{t} in 1 bezoek",
  "{t} over {n} visits": "{t} in {n} bezoeken",
  "a week on average (last full week)": "per week gemiddeld (laatste volle week)",
  "a week on average (last {n} full weeks)": "per week gemiddeld (laatste {n} volle weken)",
  "{what} up {d} over {n} sessions": "{what} {d} omhoog over {n} trainingen",
  "{what} down {d} over {n} sessions": "{what} {d} omlaag over {n} trainingen",
  "{s} sets in 1 workout": "{s} sets in 1 training",
  "{s} sets in {n} workouts": "{s} sets in {n} trainingen",
  "Every {n} weeks on {d}": "Elke {n} weken op {d}",
  "Every week on {d}": "Elke week op {d}",
  "Your rotation": "Je rotatie",
  "Push / Pull / Legs": "Push / Pull / Benen",
  "Upper / Lower": "Boven / Onder",
  "Classic pairs": "Klassieke paren",
  "One group a day": "E\u00e9n groep per dag",
  "Full body": "Hele lichaam",
  "One big group plus one add-on, whichever you trained longest ago.": "E\u00e9n grote groep plus \u00e9\u00e9n kleine, steeds degene die je het langst geleden trainde.",
  "Muscles that work together on the same day. Good for 3 or 6 days a week.": "Spieren die samenwerken op dezelfde dag. Goed voor 3 of 6 dagen per week.",
  "Upper body and legs in turn. Good for 4 days a week.": "Bovenlichaam en benen om en om. Goed voor 4 dagen per week.",
  "Each big group with the small one that helps it.": "Elke grote groep met de kleine die hem helpt.",
  "One group per session, lots of sets for it. Good for 5 or more days.": "E\u00e9n groep per training, met veel sets. Goed voor 5 of meer dagen.",
  "A bit of everything each time. Good for 2 or 3 days a week.": "Elke keer een beetje van alles. Goed voor 2 of 3 dagen per week.",
  "Push": "Push",
  "Pull": "Pull",
  "Legs": "Benen",
  "Upper body": "Bovenlichaam",
  "Lower body": "Onderlichaam",
  "Chest & triceps": "Borst & triceps",
  "Back & biceps": "Rug & biceps",
  "Legs & abs": "Benen & buik",
  "Shoulders & abs": "Schouders & buik",
  "Chest": "Borst",
  "Back": "Rug",
  "Shoulders": "Schouders",
  "Arms": "Armen",
  "Full body A": "Hele lichaam A",
  "Full body B": "Hele lichaam B",
  "Your own": "Je eigen",
  "Strength": "Kracht",
  "Muscle": "Spiermassa",
  "Endurance": "Uithoudingsvermogen",
  "Keep each exercise's sets and reps": "Sets en herhalingen per oefening houden",
  "Heavy, few reps": "Zwaar, weinig herhalingen",
  "Moderate weight, 8 to 12 reps": "Gemiddeld gewicht, 8 tot 12 herhalingen",
  "Lighter, many reps": "Lichter, veel herhalingen",
  "Treadmill": "Loopband",
  "Run": "Hardlopen",
  "Walk": "Wandelen",
  "Exercise bike": "Hometrainer",
  "Cycling": "Fietsen",
  "Cross trainer": "Crosstrainer",
  "Rower": "Roeitrainer",
  "Stair climber": "Traploper",
  "Swim": "Zwemmen",
  "Jump rope": "Touwtjespringen",
  "Other": "Anders",
  "Classic push day: these all press, so one warm-up covers them.": "Klassieke pushdag: dit zijn allemaal duwbewegingen, dus \u00e9\u00e9n warming-up dekt alles.",
  "Chest and triceps work together: do chest first, while the triceps are fresh.": "Borst en triceps werken samen: doe eerst borst, nu de triceps nog fris zijn.",
  "Back and biceps work together: do back first, while the biceps are fresh.": "Rug en biceps werken samen: doe eerst rug, nu de biceps nog fris zijn.",
  "Shoulders and triceps work together: do shoulders first.": "Schouders en triceps werken samen: doe eerst schouders.",
  "Chest and back are opposites: one rests while the other works, good for supersets.": "Borst en rug zijn tegenpolen: de een rust terwijl de ander werkt, goed voor supersets.",
  "Biceps and triceps are opposites: good for supersets.": "Biceps en triceps zijn tegenpolen: goed voor supersets.",
  "Legs and abs go well together.": "Benen en buik gaan goed samen.",
  "Biceps": "Biceps",
  "Triceps": "Triceps",
  "Abs": "Buik",
  "Body weight": "Lichaamsgewicht",
  "Body fat": "Vetpercentage",
  "Waist": "Taille",
  "Thighs": "Dijen",
  "Hips": "Heupen",
  "BMI": "BMI",
  "Waist to height": "Taille/lengte",
  "Lean mass": "Vetvrije massa",
  "FFMI": "FFMI",
  "underweight range": "ondergewicht",
  "healthy range": "gezond gewicht",
  "overweight range": "overgewicht",
  "obese range": "obesitas",
  "below 0.5 is the usual target": "onder 0,5 is het gebruikelijke doel",
  "under 0.5": "onder 0,5",
  "lean mass for your height": "vetvrije massa voor je lengte",
  "Heaviest weight": "Zwaarste gewicht",
  "Best estimated max": "Beste geschatte maximum",
  "Most reps": "Meeste herhalingen",
  "Your tracker is still running an older": "Je tracker draait nog een oudere",
  "Step goal must be at least 500.": "Stappendoel moet minstens 500 zijn.",
  "Steps today": "Stappen vandaag",
  "of {g}": "van {g}",
  "Steps toward today's goal": "Stappen richting het doel van vandaag",
  "Goal reached": "Doel gehaald",
  "{m} min at the gym": "{m} min in de sportschool",
  "{m} min, from the sets you logged": "{m} min, uit je opgeslagen sets",
  "no gym today": "vandaag geen sportschool",
  "Walking": "Lopen",
  "Gym": "Sportschool",
  "{n} steps": "{n} stappen",
  "Active calories today": "Actieve calorie\u00ebn vandaag",
  "Watch measured {k} kcal active today": "Horloge mat vandaag {k} actieve kcal",
  "What you burned by moving, estimated from your weight, steps and gym time. Your resting burn isn't included.": "Wat je verbrandde door te bewegen, geschat uit je gewicht, stappen en sportschooltijd. Je verbranding in rust telt niet mee.",
  "No data": "Geen gegevens",
  "so far": "tot nu toe",
  "watch: {k} kcal active": "horloge: {k} actieve kcal",
  "goal": "doel",
  "Steps per day, last two weeks": "Stappen per dag, afgelopen twee weken",
  "Last 7 days: {s} steps a day on average, goal reached on {g} of {d} days": "Afgelopen 7 dagen: gemiddeld {s} stappen per dag, doel gehaald op {g} van {d} dagen",
  "\u2248 {k} kcal a day": "\u2248 {k} kcal per dag",
  "Your daily history builds up from today.": "Je dagelijkse geschiedenis begint vanaf vandaag.",
  "No step counter found. Install the Home Assistant app on your phone, link your phone to your person (Settings \u2192 People), and turn on its Steps sensor.": "Geen stappenteller gevonden. Installeer de Home Assistant-app op je telefoon, koppel je telefoon aan je persoon (Instellingen \u2192 Personen) en zet de stappensensor aan.",
  "Add your body weight in Body below for the calorie estimate.": "Vul je lichaamsgewicht in bij Lichaam hieronder voor de calorieschatting.",
  "Add weight": "Gewicht toevoegen",
  "Settings": "Instellingen",
  "Step goal": "Stappendoel",
  "Reminder at": "Herinnering om",
  "Step reminder on": "Stappenherinnering aan",
  "Reminder time": "Tijd van de herinnering",
  "The reminder goes to your phone when you're below your goal at that time.": "De herinnering gaat naar je telefoon als je op dat moment onder je doel zit.",
  "No phone found for reminders: set Notifications in the integration's settings.": "Geen telefoon gevonden voor herinneringen: stel Meldingen in bij de instellingen van de integratie.",
  "Steps from {s}.": "Stappen van {s}.",
  "nothing yet": "nog niets",
  "Activity": "Activiteit",
  "Hide {ex}? Its sessions are kept.": "{ex} verbergen? De trainingen blijven bewaard.",
  "Level or incline": "Niveau of helling",
  "None": "Geen",
  "Level": "Niveau",
  "Incline (%)": "Helling (%)",
  "Has a distance (km)": "Heeft een afstand (km)",
  "Add cardio activity": "Cardio-activiteit toevoegen",
  "Type a time like 1:15 or 75 (5 seconds to 60 minutes).": "Typ een tijd zoals 1:15 of 75 (5 seconden tot 60 minuten).",
  "Own time, e.g. 1:15": "Eigen tijd, bijv. 1:15",
  "Own rest time": "Eigen rusttijd",
  "Set": "Instellen",
  "When the rest is over": "Als de rust voorbij is",
  "Vibrate": "Trillen",
  "Buzzes the phone a few times while this page is open": "Laat de telefoon een paar keer trillen als deze pagina open is",
  "Notification": "Melding",
  "Also reaches you when the phone is locked or the app is closed": "Komt ook aan als je telefoon vergrendeld is of de app dicht is",
  "Arrives silently, since vibration is off": "Komt stil binnen, want trillen staat uit",
  "Uploading the photo\u2026": "Foto uploaden\u2026",
  "Couldn't upload the photo: {e}": "Foto uploaden lukte niet: {e}",
  "Delete {m}?": "{m} verwijderen?",
  "Deleted.": "Verwijderd.",
  "Targets saved.": "Doelen opgeslagen.",
  "Add a photo or write what you ate.": "Voeg een foto toe of schrijf wat je at.",
  "Looking at your meal\u2026": "Je maaltijd wordt bekeken\u2026",
  "Working it out\u2026": "Even uitrekenen\u2026",
  "The AI couldn't estimate it: {e}": "De AI kon het niet schatten: {e}",
  "Add at least one item with a name.": "Voeg minstens \u00e9\u00e9n onderdeel met een naam toe.",
  "Meal saved.": "Maaltijd opgeslagen.",
  "Automatic: {n}": "Automatisch: {n}",
  "Last 7 days": "Afgelopen 7 dagen",
  "P": "E",
  "C": "K",
  "F": "V",
  "Fib": "Vez",
  "Meal": "Maaltijd",
  "of {t} kcal": "van {t} kcal",
  "kcal over": "kcal te veel",
  "kcal left": "kcal over",
  "Set a calorie target in Settings to see what's left.": "Stel een caloriedoel in bij Instellingen om te zien wat er over is.",
  "Includes {k} kcal burned by moving today.": "Inclusief {k} kcal verbrand door bewegen vandaag.",
  "Nothing logged yet today. Tap + Meal and take a photo.": "Vandaag nog niets. Tik op + Maaltijd en maak een foto.",
  "Nothing logged that day.": "Die dag niets opgeslagen.",
  "Grams of protein \u00b7 carbs \u00b7 fat \u00b7 fiber": "Gram eiwit \u00b7 koolhydraten \u00b7 vet \u00b7 vezels",
  "about {k} kcal and {p} g protein a day": "zo'n {k} kcal en {p} g eiwit per dag",
  "Add a meal": "Maaltijd toevoegen",
  "Remove photo": "Foto verwijderen",
  "Take or choose a photo": "Maak of kies een foto",
  "What's in it?": "Wat zit erin?",
  "e.g. 2 rotis, dal, rice cooked in ghee": "bijv. 2 roti's, dal, rijst gekookt in ghee",
  "A few words help a lot: amounts, oil or butter, sauces. The AI can't see those well.": "Een paar woorden helpen veel: hoeveelheden, olie of boter, sauzen. Die ziet de AI slecht.",
  "Estimate with AI": "Schatten met AI",
  "Enter it myself": "Zelf invullen",
  "No AI Task found in Home Assistant. Add one (e.g. Google Gemini) to estimate from photos.": "Geen AI-taak gevonden in Home Assistant. Voeg er een toe (bijv. Google Gemini) om foto's te schatten.",
  "Food": "Eten",
  "Amount": "Hoeveelheid",
  "Edit meal": "Maaltijd bewerken",
  "Check and save": "Controleren en opslaan",
  "AI estimates tend to be low. Check the amounts, especially oil, butter and sauces.": "AI-schattingen vallen vaak te laag uit. Controleer de hoeveelheden, vooral olie, boter en sauzen.",
  "e.g. Dal rice": "bijv. Dal met rijst",
  "Add item": "Onderdeel toevoegen",
  "Eat it again": "Nog een keer eten",
  "Daily targets": "Dagdoelen",
  "Save targets": "Doelen opslaan",
  "AI for photos": "AI voor foto's",
  "Home Assistant's preferred AI Task": "Voorkeurs-AI-taak van Home Assistant",
  "Pick one that can look at pictures, like Google Gemini.": "Kies er een die foto's kan bekijken, zoals Google Gemini.",
  "Comments on meals": "Opmerkingen over maaltijden",
  "A remark on your phone after each meal, in the house personality": "Een opmerking op je telefoon na elke maaltijd, in de stijl van het huis",
  "Photos are deleted after {n} days; the numbers stay.": "Foto's worden na {n} dagen verwijderd; de cijfers blijven.",
  "Calories": "Calorie\u00ebn",
  "Protein": "Eiwit",
  "Carbs": "Koolhydraten",
  "Fat": "Vet",
  "Fiber": "Vezels",
  "Breakfast": "Ontbijt",
  "Lunch": "Lunch",
  "Dinner": "Avondeten",
  "Snack": "Tussendoor",
};
// Server texts with numbers in them (progression advice and the like).
const NL_RX = [
  [new RegExp("^No history yet\\. Pick a weight you can do for (\\d+) reps with 2\u20133 left\\.$"), "Nog geen geschiedenis. Kies een gewicht waarmee je $1 herhalingen haalt met nog 2\u20133 over."],
  [new RegExp("^Hit (\\S+)\\. Go for (\\d+) reps, or hold a light plate\\.$"), "$1 gehaald. Probeer $2 herhalingen, of pak een lichte schijf."],
  [new RegExp("^Last time (.+) @ (\\S+) kg\\. Aim for (\\S+)\\.$"), "Vorige keer $1 @ $2 kg. Ga voor $3."],
  [new RegExp("^Last time (\\S+)\\. Aim for (\\S+)\\.$"), "Vorige keer $1. Ga voor $2."],
  [new RegExp("^RPE 10 two sessions running\\. Drop a step and rebuild\\.$"), "Twee keer achter elkaar RPE 10. Ga een stap terug en bouw weer op."],
  [new RegExp("^Hit (\\S+) @ (\\S+) kg at RPE \u2264 (\\S+)\\.$"), "$1 @ $2 kg gehaald bij RPE \u2264 $3."],
  [new RegExp("^Hit (\\S+) @ (\\S+) kg two sessions in a row\\.$"), "$1 @ $2 kg twee keer achter elkaar gehaald."],
  [new RegExp("^(\\S+) @ (\\S+) kg was light\\. Go up to (\\S+) kg\\.$"), "$1 @ $2 kg was licht. Ga naar $3 kg."],
  [new RegExp("^(\\S+) @ (\\S+) kg is about (\\d+) reps at (\\S+) kg\\. Use (\\S+) kg for (\\S+)\\.$"), "$1 @ $2 kg is zo'n $3 herhalingen op $4 kg. Gebruik $5 kg voor $6."],
  [new RegExp("^Hit (\\S+) but it was hard \\(RPE (\\S+)\\)\\. Repeat until it's \u2264 8\\.$"), "$1 gehaald, maar het was zwaar (RPE $2). Herhaal tot het \u2264 8 is."],
  [new RegExp("^Hit (\\S+)\\. Log RPE, or hit it once more, to unlock an increase\\.$"), "$1 gehaald. Vul RPE in, of haal het nog een keer, om omhoog te mogen."],
  [new RegExp("^(.*)\\(bodyweight\\)(.*)$"), "$1(lichaamsgewicht)$2"],
  [new RegExp("^([\\d.]+) kg fat$"), "$1 kg vet"],
];
/** A muscle group's name, translated ("Chest" / "Borst"). */
const gname = (g) => L(title(g));
const gname_ = (g) => gname(g).toLowerCase();

// ---------------------------------------------------------------- plan and combinations
const SPLIT_NAMES = {
  rotation: "Your rotation", ppl: "Push / Pull / Legs", upper_lower: "Upper / Lower",
  pairs: "Classic pairs", one_a_day: "One group a day", full: "Full body",
};
const SPLIT_ABOUT = {
  rotation: "One big group plus one add-on, whichever you trained longest ago.",
  ppl: "Muscles that work together on the same day. Good for 3 or 6 days a week.",
  upper_lower: "Upper body and legs in turn. Good for 4 days a week.",
  pairs: "Each big group with the small one that helps it.",
  one_a_day: "One group per session, lots of sets for it. Good for 5 or more days.",
  full: "A bit of everything each time. Good for 2 or 3 days a week.",
};
const DAY_NAMES = {
  push: "Push", pull: "Pull", legs: "Legs", upper: "Upper body", lower: "Lower body",
  chest_triceps: "Chest & triceps", back_biceps: "Back & biceps", legs_abs: "Legs & abs",
  shoulders_abs: "Shoulders & abs", chest: "Chest", back: "Back", shoulders: "Shoulders", arms: "Arms",
  full_a: "Full body A", full_b: "Full body B",
};
const GOAL_NAMES = { own: "Your own", strength: "Strength", muscle: "Muscle", endurance: "Endurance" };
const GOAL_ABOUT = {
  own: "Keep each exercise's sets and reps",
  strength: "Heavy, few reps", muscle: "Moderate weight, 8 to 12 reps", endurance: "Lighter, many reps",
};
// big group -> smaller muscles it also works hard
const WORKS = { chest: ["triceps", "shoulders"], shoulders: ["triceps"], back: ["biceps"] };
const PAIR_OK = [
  [["chest", "shoulders", "triceps"], "Classic push day: these all press, so one warm-up covers them."],
  [["chest", "triceps"], "Chest and triceps work together: do chest first, while the triceps are fresh."],
  [["back", "biceps"], "Back and biceps work together: do back first, while the biceps are fresh."],
  [["shoulders", "triceps"], "Shoulders and triceps work together: do shoulders first."],
  [["chest", "back"], "Chest and back are opposites: one rests while the other works, good for supersets."],
  [["biceps", "triceps"], "Biceps and triceps are opposites: good for supersets."],
  [["legs", "abs"], "Legs and abs go well together."],
];

/**
 * Tips about today's groups: still recovering, too much in one go, or a good pairing.
 * rows: the plan's per-group rows ({group, days, today}); planned: the selection is the plan's own day.
 */
function comboHints(sel, rows, mains, planned) {
  const by = Object.fromEntries(rows.map((r) => [r.group, r]));
  const yday = (g) => by[g] && !by[g].today && by[g].days === 1;
  const warn = [], ok = [];
  for (const g of sel) {
    if (yday(g) && g !== "abs") warn.push(L("{g} trained yesterday: muscles need about 48 hours to recover.", { g: gname(g) }));
  }
  for (const [big, smalls] of Object.entries(WORKS)) {
    for (const s of smalls) {
      if (sel.includes(s) && !sel.includes(big) && yday(big) && !yday(s)) {
        warn.push(L("{big} yesterday also worked your {small}: they may still be tired.", { big: gname(big), small: gname_(s) }));
      }
      if (sel.includes(big) && !sel.includes(s) && yday(s) && !yday(big)) {
        warn.push(L("{small} trained yesterday help with {big}: expect a bit less strength.", { small: gname(s), big: gname_(big) }));
      }
    }
  }
  const bigs = sel.filter((g) => mains.includes(g));
  if (!planned && (bigs.length >= 3 || sel.length >= 5)) {
    warn.push(L("That's a lot for one session: the last groups will get less effort. Two or three groups works best."));
  }
  if (!planned && sel.includes("legs") && sel.includes("back")) {
    warn.push(L("Legs and back both load your lower back: keep the heaviest lifts for one of them."));
  }
  const covered = [];
  for (const [pair, text] of PAIR_OK) {
    if (pair.every((g) => sel.includes(g)) && !covered.some((c) => pair.every((g) => c.includes(g)))) {
      covered.push(pair);
      ok.push(L(text));
    }
  }
  if (!warn.length && !ok.length && sel.length && sel.every((g) => !by[g] || by[g].days == null || by[g].days >= 2 || by[g].today)) {
    ok.push(L("Everything here is rested."));
  }
  return [...warn.map((t) => ({ ok: false, t })), ...ok.slice(0, 1).map((t) => ({ ok: true, t }))].slice(0, 3);
}

// ---------------------------------------------------------------- cardio
const ACT_NAMES = {
  treadmill: "Treadmill", run: "Run", walk: "Walk", bike: "Exercise bike", cycling: "Cycling",
  cross: "Cross trainer", rower: "Rower", stairs: "Stair climber", swim: "Swim", rope: "Jump rope", other: "Other",
};
const aname = (k) => WT.bundle?.cardio?.attributes?.names?.[k] || L(ACT_NAMES[k] || title(k));
/** Same key the server gives an activity you add. */
const cardioKey = (name) => "c_" + (String(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "x");
/** 6.5 (min per km) -> "6:30". */
const pace = (p) => (p ? `${Math.floor(p)}:${String(Math.round((p % 1) * 60)).padStart(2, "0")}` : "");
function cardioLine(c) {
  const bits = [`${num(c.minutes)} min`];
  if (c.distance) bits.push(`${num(c.distance)} km`);
  if (c.pace && ["treadmill", "run", "walk"].includes(c.activity)) bits.push(`${pace(c.pace)} /km`);
  else if (c.distance && c.minutes) bits.push(`${num(Math.round((c.distance / c.minutes) * 600) / 10)} km/h`);
  const inc = (WT.bundle?.cardio?.attributes?.activities || []).find((a) => a.key === c.activity)?.level === "incline";
  if (c.level != null) bits.push(inc ? L("{v}% incline", { v: num(c.level) }) : L("level {v}", { v: num(c.level) }));
  if (c.kcal) bits.push(`${num(c.kcal)} kcal`);
  if (c.hr) bits.push(`${num(c.hr)} bpm`);
  return bits.join(" \u00b7 ");
}

// ---------------------------------------------------------------- data layer
const WT = {
  bundle: null,
  listeners: new Set(),
  subscribed: false,
  unsub: null,
  hass: null,
  profile: null,      // chosen profile (HA user id); null = the logged-in user
  profiles: null,     // { me, owner, profiles: [{id, name, has_data}] }
  integration(hass) {
    return !!hass?.config?.components?.includes("workout_tracker");
  },
  notify() {
    this.listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  },
  ensure(hass) {
    WT_LANG.ha = hass?.locale?.language || hass?.language || WT_LANG.ha;
    if (!this.integration(hass) || !hass.connection) return;
    this.hass = hass;
    if (this.profiles === null) {
      this.profiles = { profiles: [] };
      try { this.profile = localStorage.getItem("workout-tracker-profile") || null; } catch (e) { /* storage blocked */ }
      hass.callWS({ type: "workout_tracker/profiles" }).then((r) => {
        this.profiles = r;
        if (this.profile && !r.profiles.some((p) => p.id === this.profile)) this.setProfile(null);
        this.notify();
      }).catch((err) => console.error("Workout Tracker: profiles failed", err));
    }
    // Home Assistant replaced its connection (e.g. the app came back after a while): subscribe again.
    if (this.subscribed && this.conn && hass.connection !== this.conn) {
      if (this.unsub) { try { this.unsub(); } catch (e) { /* already closed */ } }
      this.unsub = null;
      this.subscribed = false;
    }
    if (!this.watching) {
      this.watching = true;
      // back in the app or the tab: fetch what may have been missed
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") this.refresh();
      });
    }
    if (this.subscribed) return;
    this.subscribed = true;
    this.conn = hass.connection;
    try {
      hass.connection.addEventListener("ready", () => this.refresh());   // reconnected after a drop
    } catch (e) { /* older frontend */ }
    const msg = { type: "workout_tracker/subscribe" };
    if (this.profile) msg.profile = this.profile;
    // A switch of profile can happen before the old subscription is confirmed;
    // the generation number keeps a late update from the old one out.
    const gen = this.gen = (this.gen || 0) + 1;
    hass.connection.subscribeMessage((bundle) => {
      if (gen !== this.gen) return;
      this.seq = (this.seq || 0) + 1;
      this.bundle = bundle;
      this.notify();
    }, msg).then((unsub) => {
      if (gen === this.gen) this.unsub = unsub;
      else { try { unsub(); } catch (e) { /* already closed */ } }
    }).catch((err) => {
      if (gen !== this.gen) return;
      this.subscribed = false;
      console.error("Workout Tracker: subscribe failed", err);
    });
  },
  /** Fetch the current data directly (if a live update went missing). */
  refresh() {
    const hass = this.hass;
    if (!hass || !this.integration(hass)) return Promise.resolve();
    const gen = this.gen;
    const msg = { type: "workout_tracker/bundle" };
    if (this.profile) msg.profile = this.profile;
    return hass.callWS(msg).then((bundle) => {
      if (gen !== this.gen) return;
      this.seq = (this.seq || 0) + 1;
      this.bundle = bundle;
      this.notify();
    }).catch(() => { /* older server or not ready: the subscription still works */ });
  },
  /** Whose data is shown. */
  current() {
    return this.profile || this.profiles?.me || null;
  },
  setProfile(id) {
    const me = this.profiles?.me;
    this.profile = id && id !== me ? id : null;
    try {
      if (this.profile) localStorage.setItem("workout-tracker-profile", this.profile);
      else localStorage.removeItem("workout-tracker-profile");
    } catch (e) { /* storage blocked */ }
    if (this.unsub) { try { this.unsub(); } catch (e) { /* already closed */ } }
    this.unsub = null;
    this.subscribed = false;
    this.bundle = null;
    this.notify();
    if (this.hass) this.ensure(this.hass);
  },
};

/** One part of the tracker's data: plan, view, selected, day, stats or export. */
function wtGet(hass, part) {
  if (WT.integration(hass)) return WT.bundle?.[part] || null;
  return hass?.states[`pyscript.workout_${part}`];
}

const INT_SERVICE = { workout_select: "select_exercise" };
function wtCall(hass, service, data = {}) {
  if (WT.integration(hass)) {
    const d = WT.profile ? { ...data, profile: WT.profile } : data;
    const before = WT.seq || 0;
    // If no live update arrives shortly after the change, fetch the data ourselves.
    const check = () => setTimeout(() => { if ((WT.seq || 0) === before) WT.refresh(); }, 800);
    return hass.callService("workout_tracker", INT_SERVICE[service] || service.replace(/^workout_/, ""), d)
      .then((r) => { check(); return r; });
  }
  return hass.callService("pyscript", service, data);
}

/** True when the back end keeps today's selection itself (all current versions). */
function wtOwnSelection(hass) {
  const a = wtGet(hass, "plan")?.attributes;
  return !!a && "current_main" in a;
}

function wtMain(hass) {
  if (wtOwnSelection(hass)) return wtGet(hass, "plan").attributes.current_main || "";
  return (hass?.states["input_select.workout_main"]?.state || "").toLowerCase();
}

/** Today's groups (all of them, big groups first). */
function wtGroups(hass) {
  const a = wtGet(hass, "plan")?.attributes;
  if (a && "current_groups" in a) return a.current_groups;
  const m = wtMain(hass);
  return [m, ...(a?.addon || []).map((r) => r.group).filter((g) => wtAddonOn(hass, g))].filter(Boolean);
}

function wtAddonOn(hass, group) {
  if (wtOwnSelection(hass)) return (wtGet(hass, "plan").attributes.current_addons || []).includes(group);
  return hass?.states[`input_boolean.workout_add_${group}`]?.state === "on";
}

/** Dark theme? Home Assistant's flag, or light text (custom dark themes). */
function wtIsDark(el, hass) {
  return true;   // one look everywhere: the dark design shared with the home dashboard
}
function wtIsDarkTheme(el, hass) {
  if (hass?.themes?.darkMode) return true;
  const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(getComputedStyle(el).color || "");
  if (!m) return false;
  const [r, g, b] = m.slice(1, 4).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6;
}

/**
 * The card's frame (styles + ha-card) is made once; renders only replace
 * what's inside it. A new ha-card draws itself a moment after it's created,
 * so rebuilding it each time briefly emptied the page and the browser
 * jumped back to the top.
 */
function wtBody(el, css) {
  if (!el._wtFrame || !el._wtFrame.isConnected) {
    el.shadowRoot.innerHTML = `<style>${css}</style><ha-card><div class="wt-body"></div></ha-card>`;
    el._wtFrame = el.shadowRoot.querySelector(".wt-body");
  }
  const frame = el._wtFrame;
  // Assigning innerHTML goes through wtPaint, which keeps the scroll position.
  return { set innerHTML(html) { wtPaint(el, frame, html); } };
}

/** Everything that scrolls around `el`: the page and any scrolling box
 * Home Assistant puts the panel in (looking through shadow roots). */
function wtScrollers(el) {
  const out = [];
  let n = el;
  while (n) {
    if (n.nodeType === 1 && n.scrollHeight > n.clientHeight + 1) out.push(n);
    n = n.parentNode || n.host || null;
  }
  const doc = document.scrollingElement || document.documentElement;
  if (!out.includes(doc)) out.push(doc);
  return out;
}

/** Redraw a card's contents without moving the page. */
function wtPaint(el, frame, html) {
  const h = el.offsetHeight;
  const keep = h ? wtScrollers(el).map((n) => [n, n.scrollTop]).filter(([, t]) => t > 0) : [];
  if (h) el.style.minHeight = `${h}px`;
  frame.innerHTML = html;
  const restore = () => keep.forEach(([n, t]) => { if (Math.abs(n.scrollTop - t) > 1) n.scrollTop = t; });
  restore();
  if (el._wtScrollsItself) {          // the card scrolls somewhere on purpose right after
    el._wtScrollsItself = false;
    requestAnimationFrame(() => { el.style.minHeight = ""; });
    return;
  }
  requestAnimationFrame(() => {
    restore();
    requestAnimationFrame(() => { el.style.minHeight = ""; restore(); });
  });
}

function localISO(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadFont() {
  if (document.querySelector(`link[href="${FONT_URL}"]`)) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = FONT_URL;
  document.head.appendChild(l);
}

class WorkoutCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._sel = null;      // exercise the local inputs belong to
    this._todayCount = -1;
    this._w = 0;
    this._r = 15;
    this._rpe = null;
    this._busy = false;
    this._flash = "";
    this._newName = "";
    this._newGroup = "";
    this._newStep = "2.5";
    this._manageOpen = false;
    this._newDemo = null;     // library exercise picked in the add form
    this._demoOpen = false;   // big demo + instructions shown
    this._picker = null;      // {mode: "add" | "demo", q, group} while searching the library
    this._restMenu = false;
    loadFont();
    this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
    this.shadowRoot.addEventListener("input", (e) => this._onInput(e));
    this.shadowRoot.addEventListener("change", (e) => this._onInput(e));
    this.shadowRoot.addEventListener("toggle", (e) => {
      if (e.target.classList?.contains("manage")) this._manageOpen = e.target.open;
    }, true);
  }

  setConfig(config) {
    this._config = config || {};
  }

  getCardSize() {
    return 12;
  }

  getGridOptions() {
    return { columns: "full" };
  }

  connectedCallback() {
    this._onStore = () => this._update();
    WT.listeners.add(this._onStore);
  }

  disconnectedCallback() {
    WT.listeners.delete(this._onStore);
    this._stopTick();
  }

  set hass(hass) {
    this._hass = hass;
    this.toggleAttribute("data-dark", wtIsDark(this, hass));
    WT.ensure(hass);
    this._update();
  }

  _update() {
    const hass = this._hass;
    if (!hass) return;
    let key = ["plan", "view", "selected", "rest", "cardio"].map((p) => wtGet(hass, p)?.last_updated || "-").join("|") + WT_LANG.get();
    if (!WT.integration(hass)) {
      key += ["input_select.workout_main", "input_boolean.workout_add_biceps",
        "input_boolean.workout_add_triceps", "input_boolean.workout_add_abs"]
        .map((id) => hass.states[id]?.last_updated || "-").join("|");
    }
    if (key === this._key) return;
    this._key = key;
    this._syncLocal();
    this._render();
  }

  // ---------------------------------------------------------------- state
  _st(id) {
    const m = /^pyscript\.workout_(\w+)$/.exec(id);
    return m ? wtGet(this._hass, m[1]) : this._hass?.states[id];
  }

  _syncLocal() {
    const sel = this._st("pyscript.workout_selected");
    if (!sel || sel.state === "none") return;
    const a = sel.attributes;
    const today = a.today || [];
    const work = today.filter((t) => t.kind !== "warmup");
    if (sel.state !== this._sel || (a.log_day || null) !== this._logDay) {
      this._sel = sel.state;
      this._logDay = a.log_day || null;
      this._todayCount = today.length;
      this._noteEdit = false;
      this._warm = !!a.warmup_default;
      const last = work[work.length - 1];
      if (this._warm && a.warmup_weight) { this._w = a.warmup_weight; this._r = a.default_reps ?? 15; }
      else {
        this._w = last ? last.weight : a.default_weight ?? 0;
        this._r = last ? last.reps : a.default_reps ?? 15;
      }
      this._rpe = null;
      this._pendingEx = null;
    } else if (today.length !== this._todayCount) {
      const grew = today.length > this._todayCount;
      this._todayCount = today.length;
      this._rpe = null;
      const just = today[today.length - 1];
      if (grew && just && just.kind === "warmup") {
        // Warm-up done: switch to the working weight for the next set.
        this._warm = false;
        this._w = a.default_weight ?? this._w;
        this._r = a.default_reps ?? this._r;
      } else if (!grew && !today.length && a.warmup_default) {
        this._warm = true;
      }
    }
  }

  _call(service, data = {}) {
    return wtCall(this._hass, service, data);
  }

  _haptic(kind) {
    this.dispatchEvent(new CustomEvent("haptic", { detail: kind, bubbles: true, composed: true }));
  }

  // --------------------------------------------------------------- events
  async _onClick(e) {
    const btn = e.target.closest("[data-action]");
    if (!btn || btn.disabled) return;
    const act = btn.dataset.action;
    const sel = this._st("pyscript.workout_selected");
    const step = Number(sel?.attributes.step) || 2.5;

    switch (act) {
      case "main":
        if (this._planAware()) this._call("workout_toggle_group", { group: btn.dataset.g });
        else if (wtOwnSelection(this._hass)) this._call("workout_select_main", { group: btn.dataset.g });
        else this._hass.callService("input_select", "select_option", {
          entity_id: "input_select.workout_main", option: title(btn.dataset.g),
        });
        break;
      case "addon":
        if (wtOwnSelection(this._hass)) this._call("workout_toggle_addon", { group: btn.dataset.g });
        else this._hass.callService("input_boolean", "toggle", {
          entity_id: `input_boolean.workout_add_${btn.dataset.g}`,
        });
        break;
      case "suggest":
        this._call("workout_suggest");
        break;
      case "plan-open":
        this._planEdit = this._planEdit ? null : { ...(wtGet(this._hass, "plan")?.attributes.program || { split: "rotation", goal: "own" }) };
        this._render();
        break;
      case "plan-split":
        this._planEdit.split = btn.dataset.k;
        this._render();
        break;
      case "plan-goal":
        this._planEdit.goal = btn.dataset.k;
        this._render();
        break;
      case "plan-save": {
        const pe = this._planEdit;
        this._planEdit = null;
        this._render();
        this._call("workout_set_program", { split: pe.split, goal: pe.goal });
        break;
      }
      case "cardio-toggle":
        this._cardioOn = !this._showCardio();
        if (!this._cardioOn) this._cardio = null;
        this._render();
        break;
      case "cardio-pick":
        this._cardio = btn.dataset.k;
        this._cardioForm = null;
        this._render();
        break;
      case "c-step": {
        this._readCardio();
        const f = this._cardioForm, k = btn.dataset.f, d = Number(btn.dataset.d);
        f[k] = Math.max(k === "level" ? -10 : 0, Math.round(((Number(f[k]) || 0) + d) * 100) / 100);
        this._render();
        break;
      }
      case "c-more":
        this._readCardio();
        this._cardioMore = !this._cardioMore;
        this._render();
        break;
      case "c-log": {
        this._readCardio();
        const f = this._cardioForm;
        if (!(Number(f.minutes) > 0)) return;
        const data = { activity: this._cardio, minutes: Number(f.minutes) };
        for (const k of ["distance", "level", "kcal", "hr"]) if (f[k] !== "" && f[k] != null && !isNaN(Number(f[k]))) data[k] = Number(f[k]);
        this._busy = true;
        this._render();
        try {
          await this._call("workout_log_cardio", data);
          this._haptic("success");
          this._flash = L("Logged {m} min {a}", { m: num(f.minutes), a: aname(this._cardio).toLowerCase() });
          setTimeout(() => { this._flash = ""; this._render(); }, 1800);
        } catch (err) {
          this._flash = L("Couldn't log it: {e}", { e: err.message || err });
        }
        this._busy = false;
        this._render();
        break;
      }
      case "c-del":
        if (confirm(L("Delete this cardio session?"))) this._call("workout_delete_cardio", { entry_id: Number(btn.dataset.id) });
        break;
      case "day":
        this._call("workout_set_day", { day: btn.dataset.d });
        break;
      case "ex":
        this._cardio = null;
        this._pendingEx = btn.dataset.name;
        this._render();
        this._call("workout_select", { exercise: btn.dataset.name });
        break;
      case "w-":
      case "w+":
        this._readInputs();
        this._w = Math.max(0, Math.round((this._w + (act === "w+" ? step : -step)) * 100) / 100);
        this._render();
        break;
      case "r-":
      case "r+":
        this._readInputs();
        this._r = Math.max(1, this._r + (act === "r+" ? 1 : -1));
        this._render();
        break;
      case "rpe": {
        const v = Number(btn.dataset.v);
        this._readInputs();
        this._rpe = this._rpe === v ? null : v;
        this._render();
        break;
      }
      case "log": {
        this._readInputs();
        if (!sel || sel.state === "none") return;
        this._busy = true;
        this._render();
        try {
          await this._call("workout_log_set", {
            exercise: sel.state, weight: this._w, reps: this._r, rpe: this._rpe ?? 0, warmup: !!this._warm,
          });
          this._haptic("success");
          this._flash = L(this._warm ? "Logged warm-up {r} \u00d7 {w} kg" : "Logged {r} \u00d7 {w} kg", { r: this._r, w: num(this._w) });
          setTimeout(() => { this._flash = ""; this._render(); }, 1800);
        } catch (err) {
          this._flash = L("Couldn't log the set: {e}", { e: err.message || err });
          this._haptic("failure");
        }
        this._busy = false;
        this._render();
        break;
      }
      case "warm":
        this._readInputs();
        this._warm = !this._warm;
        if (this._warm && sel.attributes.warmup_weight) this._w = sel.attributes.warmup_weight;
        else if (!this._warm) this._w = sel.attributes.default_weight ?? this._w;
        this._render();
        break;
      case "note-edit":
        this._noteEdit = true;
        this._render();
        this.shadowRoot.getElementById("note-in")?.focus();
        break;
      case "note-cancel":
        this._noteEdit = false;
        this._render();
        break;
      case "note-save": {
        const v = this.shadowRoot.getElementById("note-in")?.value ?? "";
        this._noteEdit = false;
        this._render();
        this._call("workout_set_note", { exercise: sel.state, note: v });
        break;
      }
      case "pr-ok":
        this._prSeen = btn.dataset.id;
        this._render();
        break;
      case "gym-start":
        this._call("workout_gym_start");
        break;
      case "gym-end":
        if (confirm(L("End this gym visit now?"))) this._call("workout_gym_end");
        break;
      case "rpeall":
        if (this._rpe) this._call("workout_rpe_all", { exercise: sel.state, rpe: this._rpe });
        break;
      case "undo":
        this._call("workout_undo", { exercise: sel.state });
        this._haptic("light");
        break;
      case "add": {
        this._readInputs();
        const name = this._newName.trim();
        if (!name) {
          this._flashAdd = L("Type a name first.");
          this._render();
          return;
        }
        if (this._newGroup === "__cardio") {
          await this._call("workout_add_cardio_activity", { name, distance: !!this._newDist, level: this._newLevel || "" });
          this._cardioOn = true;
          this._cardio = cardioKey(name);
          this._cardioForm = null;
          this._flashAdd = L("Added {name}.", { name });
          this._newName = "";
          this._render();
          break;
        }
        const data = { name, group: this._newGroup, step: Number(this._newStep) };
        if (this._newDemo) data.demo = this._newDemo;
        await this._call("workout_add_exercise", data);
        this._flashAdd = L("Added {name}.", { name });
        this._newName = "";
        this._newDemo = null;
        this._render();
        break;
      }
      case "demo-toggle":
        this._demoOpen = !this._demoOpen;
        this._picker = null;
        if (this._demoOpen) LIB.load().then(() => this._render()).catch(() => {});
        this._render();
        break;
      case "demo-change":
        this._openPicker("demo", sel?.attributes.group || "");
        break;
      case "demo-remove":
        if (sel && confirm(L("Remove the demo from {ex}?", { ex: sel.state }))) {
          this._demoOpen = false;
          this._call("workout_set_demo", { exercise: sel.state, demo: "" });
        }
        break;
      case "lib-open":
        this._readInputs();
        this._openPicker("add", "");
        break;
      case "lib-g":
        this._picker.group = btn.dataset.g;
        this._render();
        break;
      case "lib-close":
        this._picker = null;
        this._render();
        break;
      case "lib-pick": {
        const x = LIB.byId?.get(btn.dataset.id);
        if (!x) return;
        if (this._picker?.mode === "demo") {
          this._picker = null;
          this._demoOpen = true;
          this._render();
          this._call("workout_set_demo", { exercise: sel.state, demo: x.id });
        } else {
          const groups = this._groupList();
          this._newName = x.n;
          this._newGroup = groups.includes(x.g) ? x.g : this._newGroup;
          this._newStep = String(x.st);
          this._newDemo = x.id;
          this._picker = null;
          this._flashAdd = "";
          this._render();
        }
        break;
      }
      case "new-demo-clear":
        this._newDemo = null;
        this._render();
        break;
      case "rest-menu":
        this._restMenu = !this._restMenu;
        this._render();
        break;
      case "rest-set":
        this._restErr = "";
        this._call("workout_rest_settings", { seconds: Number(btn.dataset.s) });
        break;
      case "rest-custom": {
        const v = parseRest(this.shadowRoot.getElementById("rest-own")?.value);
        if (v == null || v < 5 || v > 3600) {
          this._restErr = L("Type a time like 1:15 or 75 (5 seconds to 60 minutes).");
          this._render();
          break;
        }
        this._restErr = "";
        this._call("workout_rest_settings", { seconds: v });
        break;
      }
      case "rest-notify":
        this._call("workout_rest_settings", { notify: btn.getAttribute("aria-pressed") !== "true" });
        break;
      case "rest-vibrate": {
        const on = btn.getAttribute("aria-pressed") !== "true";
        this._call("workout_rest_settings", { vibrate: on });
        if (on) this._buzz("test-" + Date.now(), true);     // feel what it's like
        break;
      }
      case "rest-start":
        this._restMenu = false;
        this._call("workout_rest_start", { exercise: sel?.state });
        break;
      case "rest-add":
        this._call("workout_rest_add", { seconds: Number(btn.dataset.s) });
        break;
      case "rest-stop":
        this._call("workout_rest_stop");
        break;
      case "rest-dismiss":
        this._restOver = null;
        this._render();
        break;
      case "hide-cardio":
        if (this._cardio && confirm(L("Hide {ex}? Its sessions are kept.", { ex: aname(this._cardio) }))) {
          this._call("workout_hide_cardio_activity", { activity: this._cardio });
          this._cardio = null;
        }
        break;
      case "hide":
        if (sel && confirm(L("Hide {ex}? Its history is kept, and adding it again with the same name brings it back.", { ex: sel.state }))) {
          this._call("workout_hide_exercise", { exercise: sel.state });
        }
        break;
    }
  }

  _onInput(e) {
    const t = e.target;
    if (t.id === "log-date" && e.type === "change" && t.value) {
      this._call("workout_set_day", { day: t.value === localISO(0) ? "today" : t.value });
      return;
    }
    if (t.id === "lib-q") {
      this._picker.q = t.value;
      const list = this.shadowRoot.querySelector(".lib-list");
      if (list) list.innerHTML = this._libItems();
      return;
    }
    if (t.id === "new-name") this._newName = t.value;
    if (t.id === "new-group") {
      const was = this._newGroup === "__cardio";
      this._newGroup = t.value;
      if (was !== (t.value === "__cardio")) { this._readInputs(); this._render(); }
    }
    if (t.id === "new-dist") this._newDist = t.checked;
    if (t.id === "new-level") this._newLevel = t.value;
    if (t.id === "new-step") this._newStep = t.value;
    if (t.id === "w" || t.id === "r") this._readInputs();
    if (t.dataset?.cf) this._readCardio();
    if (t.id === "rest-own") this._restOwn = t.value;
  }

  _openPicker(mode, group) {
    this._picker = { mode, q: "", group };
    this._render();
    LIB.load().then(() => {
      this._render();
      this.shadowRoot.getElementById("lib-q")?.focus();
    }).catch((err) => {
      this._picker = { ...this._picker, error: String(err.message || err) };
      this._render();
    });
  }

  _groupList() {
    const p = this._st("pyscript.workout_plan")?.attributes || {};
    return [...(p.main || []), ...(p.addon || [])].map((r) => r.group);
  }

  /** The page knows about plans (integration 1.5+). */
  _planAware() {
    return "current_groups" in (wtGet(this._hass, "plan")?.attributes || {});
  }

  _showCardio() {
    const c = wtGet(this._hass, "cardio");
    if (!c || !c.attributes.activities) return false;
    return this._cardioOn ?? (c.attributes.today || []).length > 0;
  }

  _readCardio() {
    const f = this._cardioForm;
    if (!f) return;
    this.shadowRoot.querySelectorAll("[data-cf]").forEach((i) => {
      const v = i.value.replace(",", ".");
      f[i.dataset.cf] = v === "" ? "" : isNaN(Number(v)) ? f[i.dataset.cf] : Number(v);
    });
  }

  _readInputs() {
    const w = this.shadowRoot.getElementById("w");
    const r = this.shadowRoot.getElementById("r");
    if (w && w.value !== "" && !isNaN(Number(w.value.replace(",", ".")))) this._w = Number(w.value.replace(",", "."));
    if (r && r.value !== "" && !isNaN(Number(r.value))) this._r = Math.max(1, Math.round(Number(r.value)));
  }

  // --------------------------------------------------------------- render
  _render() {
    if (!this._hass) return;
    const plan = this._st("pyscript.workout_plan");
    const view = this._st("pyscript.workout_view");
    const sel = this._st("pyscript.workout_selected");

    if (!plan || !view) {
      wtBody(this, CSS).innerHTML = `<div class="wc empty card">
        <p class="big">${WT.integration(this._hass) ? L("Loading\u2026") : "Waiting for the tracker"}</p>
        <p>The workout entities don't exist yet. Check that Pyscript is installed with
        "Allow all imports" on, then look in Settings \u2192 System \u2192 Logs for <code>pyscript</code>.</p>
      </div>`;
      return;
    }

    // keep focus/caret for the text field across re-renders
    const active = this.shadowRoot.activeElement?.id;

    wtBody(this, CSS).innerHTML = `
      <div class="wc"><div class="cols">
        <div class="card col-a">
          ${this._renderDay(plan, view)}
          ${this._renderExercises(view, sel)}
        </div>
        <div class="card col-b">
          ${this._cardio && this._showCardio() ? this._renderCardio()
            : sel && sel.state !== "none" ? this._renderLog(sel) + this._renderHistory(sel) : `<p class="hint">${L("Pick an exercise to start logging.")}</p>`}
        </div>
        <div class="card col-c">${this._renderManage(plan, sel)}</div>
      </div></div>`;

    if (active === "new-name" || active === "lib-q") {
      const el = this.shadowRoot.getElementById(active);
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }
    this._syncTick();
  }

  // ------------------------------------------------------------ rest timer
  _rest() {
    const r = wtGet(this._hass, "rest");
    return r && r.attributes && "seconds" in r.attributes ? r : null;
  }

  _syncTick() {
    const r = this._rest();
    if (r && r.state === "running") {
      if (!this._tick) this._tick = setInterval(() => this._paintRest(), 250);
      this._paintRest();
    } else {
      this._stopTick();
    }
  }

  _stopTick() {
    if (this._tick) clearInterval(this._tick);
    this._tick = null;
  }

  /** Update the countdown in place, without re-rendering the card. */
  _paintRest() {
    const r = this._rest();
    const box = this.shadowRoot.querySelector(".rest.on");
    if (!r || r.state !== "running" || !box) return;
    const a = r.attributes;
    const left = (a.ends - Date.now()) / 1000;
    const total = Math.max(1, (a.ends - a.started) / 1000);
    box.querySelector(".rest-time").textContent = left > 0 ? mmss(left) : "Go";
    box.querySelector(".rest-bar i").style.transform = `scaleX(${Math.max(0, Math.min(1, left / total))})`;
    if (left <= 0 && !box.classList.contains("over")) {
      box.classList.add("over");
      box.querySelector(".rest-lbl").textContent = L("Rest over");
      this._buzz(a.started);
    }
  }

  /** Rest over: buzz the phone (unless vibration is off). In the Home Assistant app on
   * iPhone this uses the app's haptics; Android browsers and the Android app vibrate. */
  _buzz(token, force) {
    if (this._buzzed === token) return;
    this._buzzed = token;
    const on = force || (this._rest()?.attributes?.vibrate ?? true);
    if (!on) return;
    [0, 350, 700, 1400, 1750].forEach((ms, i) => setTimeout(() => this._haptic(i % 3 === 2 ? "warning" : "heavy"), ms));
    try { navigator.vibrate?.([400, 150, 400, 150, 400]); } catch (e) { /* not supported */ }
  }

  _renderRest(sel) {
    const r = this._rest();
    if (!r || (sel.attributes.log_day)) return "";
    const a = r.attributes;
    // The timer ran out (rather than being skipped): say so for a little while.
    const prev = this._lastRest;
    this._lastRest = r.state === "running" ? { ends: a.ends, started: a.started } : null;
    if (r.state === "running") this._restOver = null;
    else if (prev && Date.now() >= prev.ends - 1500) {
      this._restOver = { until: Date.now() + 15000, started: prev.started };
      this._buzz(prev.started);
      setTimeout(() => this._render(), 15100);
    }
    if (r.state !== "running" && this._restOver && Date.now() < this._restOver.until) {
      return `<div class="rest on over" role="status">
        <div class="rest-row">
          <span class="rest-time">Go</span>
          <span class="rest-lbl">${L("Rest over: time for the next set")}</span>
          <button class="chip" data-action="rest-dismiss">OK</button>
        </div>
      </div>`;
    }
    if (r.state === "running") {
      return `<div class="rest on" role="timer" aria-live="off">
        <div class="rest-bar"><i></i></div>
        <div class="rest-row">
          <span class="rest-time">${mmss((a.ends - Date.now()) / 1000)}</span>
          <span class="rest-lbl">${a.exercise && a.exercise !== sel.state ? L("Rest after {ex}", { ex: esc(a.exercise) }) : L("Rest")}</span>
          <button class="chip" data-action="rest-add" data-s="-15" aria-label="15 seconds less">\u221215</button>
          <button class="chip" data-action="rest-add" data-s="15" aria-label="15 seconds more">+15</button>
          <button class="chip" data-action="rest-stop">${L("Skip")}</button>
        </div>
      </div>`;
    }
    const len = a.seconds ? mmss(a.seconds) : "off";
    const vib = a.vibrate ?? true;
    const choices = [0, ...new Set([...REST_CHOICES, ...(a.seconds ? [a.seconds] : [])])].sort((x, y) => x - y);
    const sw = (action, on, label, sub) => `<button class="rest-sw" data-action="${action}" role="switch" aria-checked="${on}" aria-pressed="${on}">
        <span><b>${label}</b><small>${sub}</small></span><i class="sw ${on ? "on" : ""}"></i></button>`;
    const menu = this._restMenu ? `<div class="rest-menu">
        <p class="rest-h">${L("Rest between sets")}</p>
        <div class="rest-opts" role="group" aria-label="${L("Rest between sets")}">
          ${choices.map((v) => `<button class="chip ${v === a.seconds ? "on" : ""}" data-action="rest-set" data-s="${v}" aria-pressed="${v === a.seconds}">${v ? mmss(v) : L("Off")}</button>`).join("")}
        </div>
        <div class="rest-own">
          <input id="rest-own" inputmode="numeric" value="${esc(this._restOwn || "")}" placeholder="${L("Own time, e.g. 1:15")}" aria-label="${L("Own rest time")}">
          <button class="chip" data-action="rest-custom">${L("Set")}</button>
        </div>
        ${this._restErr ? `<p class="hint small">${esc(this._restErr)}</p>` : ""}
        <p class="rest-h">${L("When the rest is over")}</p>
        ${sw("rest-vibrate", vib, L("Vibrate"), L("Buzzes the phone a few times while this page is open"))}
        ${a.phone ? sw("rest-notify", !!a.notify, L("Notification"), vib ? L("Also reaches you when the phone is locked or the app is closed") : L("Arrives silently, since vibration is off")) : ""}
        <button class="link" data-action="rest-start">${L("Start a rest now")}</button>
      </div>` : "";
    return `<div class="rest">
      <button class="link quiet" data-action="rest-menu" aria-expanded="${this._restMenu}">${a.seconds ? L("Rest timer: {t} after each set", { t: len }) : L("Rest timer: off")}</button>
      ${menu}
    </div>`;
  }

  // ------------------------------------------------------------ demos and library
  _renderDemoThumb(sel) {
    if (!WT.integration(this._hass)) return "";
    const id = sel.attributes.demo;
    if (!id) {
      return `<button class="demo-thumb none" data-action="demo-change" aria-label="${L("Add a demo picture")}">+ demo</button>`;
    }
    return `<button class="demo-thumb ${this._demoOpen ? "open" : ""}" data-action="demo-toggle"
      aria-expanded="${this._demoOpen}" aria-label="${this._demoOpen ? L("Hide how to do it") : L("Show how to do it")}">${demoAnim(id)}</button>`;
  }

  _renderDemoPanel(sel) {
    if (this._picker?.mode === "demo") return this._renderPicker();
    const id = sel.attributes.demo;
    if (!this._demoOpen || !id) return "";
    const x = LIB.byId?.get(id);
    const muscles = x ? [x.m.map(title).join(", "), x.s.length ? L("also {m}", { m: x.s.join(", ") }) : ""].filter(Boolean).join(" \u00b7 ") : "";
    return `<div class="demo-panel">
      ${demoAnim(id, "big")}
      ${x ? `<p class="demo-meta"><b>${esc(x.n)}</b><span>${esc(muscles)}${x.e ? ` \u00b7 ${esc(x.e)}` : ""}</span></p>
        <ol class="howto">${x.i.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>`
        : `<p class="hint">${L("Loading the instructions\u2026")}</p>`}
      <div class="demo-tools">
        <button class="link" data-action="demo-change">${L("Pick a different demo")}</button>
        <button class="link quiet" data-action="demo-remove">${L("Remove")}</button>
        <button class="link quiet" data-action="demo-toggle">${L("Close")}</button>
      </div>
    </div>`;
  }

  _renderPicker() {
    const pk = this._picker;
    const groups = this._groupList();
    const sel = this._st("pyscript.workout_selected");
    const head = pk.mode === "demo"
      ? L("Demo for {ex}", { ex: `<b>${esc(sel?.state || "")}</b>` })
      : L("Find an exercise in the library");
    return `<div class="picker">
      <p class="picker-head">${head}</p>
      <input id="lib-q" type="search" value="${esc(pk.q)}" placeholder="${L("Search {n} exercises, e.g. cable fly", { n: LIB.list ? LIB.list.length : "" })}" autocomplete="off" enterkeyhint="search">
      <div class="lib-groups">
        <button class="chip ${!pk.group ? "on" : ""}" data-action="lib-g" data-g="">${L("All")}</button>
        ${groups.map((g) => `<button class="chip ${pk.group === g ? "on" : ""}" data-action="lib-g" data-g="${esc(g)}">${esc(gname(g))}</button>`).join("")}
      </div>
      <ul class="lib-list">${pk.error ? `<li class="hint">${L("Couldn't load the library ({e}).", { e: esc(pk.error) })}</li>` : this._libItems()}</ul>
      <button class="link quiet" data-action="lib-close">${L("Cancel")}</button>
    </div>`;
  }

  _libItems() {
    const pk = this._picker;
    if (!LIB.list) return `<li class="hint">${L("Loading\u2026")}</li>`;
    const found = LIB.search(pk.q, pk.group);
    if (!found.length) return `<li class="hint">${pk.group ? L("Nothing found. Try fewer words, or All groups.") : L("Nothing found. Try fewer words.")}</li>`;
    return found.map((x) => `<li><button data-action="lib-pick" data-id="${esc(x.id)}">
        ${x.f ? `<img src="${demoSrc(x.id, 0)}" alt="" loading="lazy" decoding="async">` : `<span class="noimg"></span>`}
        <span><b>${esc(x.n)}</b><small>${esc([title(x.m[0] || ""), x.e].filter(Boolean).join(" \u00b7 "))}</small></span>
      </button></li>`).join("");
  }

  _renderDay(plan, view) {
    const p = plan.attributes;
    const sel = wtGroups(this._hass);
    const planned = p.next_groups || [p.next_main, p.next_addon].filter(Boolean);
    const offPlan = sel.length !== planned.length || planned.some((g) => !sel.includes(g));
    const prog = p.program || { split: "rotation", goal: "own" };
    const split = prog.split !== "rotation" && p.next_day;
    const mains = (p.main || []).map((r) => r.group);
    const cardio = wtGet(this._hass, "cardio")?.attributes;

    const chip = (r, kind, on) => {
      const when = r.today ? L("today") : r.days == null ? L("new") : r.days === 0 ? L("today") : L("{n}d", { n: r.days });
      const due = planned.includes(r.group);
      return `<button class="g ${on ? "on" : ""} ${due ? "due" : ""}" data-action="${kind}" data-g="${esc(r.group)}"
        aria-pressed="${on}" title="${due ? L("Due today") : ""}">
        <span>${esc(gname(r.group))}</span><small>${when}</small></button>`;
    };
    const cardioChip = cardio?.activities
      ? `<button class="g cardio ${this._showCardio() ? "on" : ""}" data-action="cardio-toggle" aria-pressed="${this._showCardio()}">
          <span>${L("Cardio")}</span><small>${cardio.week_minutes ? L("{m} min wk", { m: cardio.week_minutes }) : L("none yet")}</small></button>`
      : "";
    const hints = this._planAware() ? comboHints(sel, [...(p.main || []), ...(p.addon || [])], mains, !offPlan) : [];
    const dayName = (k) => L(DAY_NAMES[k] || title(k));
    const planLine = this._planAware() ? `<div class="planline">
        <span>${split ? L("{plan} \u00b7 today: {day}", { plan: L(SPLIT_NAMES[prog.split]), day: `<b>${esc(dayName(p.next_day))}</b>` })
          : L("{plan} \u00b7 today's suggestion", { plan: L(SPLIT_NAMES.rotation) })}</span>
        <button class="link" data-action="plan-open" aria-expanded="${!!this._planEdit}">${this._planEdit ? L("Close") : L("Change plan")}</button>
      </div>` : "";
    const queue = split && (p.queue || []).length > 1
      ? `<p class="queue">${L("Then")}: ${p.queue.slice(1).map((k) => esc(dayName(k))).join(" \u2192 ")}</p>` : "";

    return `<header class="day">
      ${planLine}
      ${this._planEdit ? this._renderPlanEdit(p) : ""}
      <h1>${sel.length ? `<span>${esc(gname(sel[0]))}</span>${sel.slice(1).map((g) => `<em>+ ${esc(gname_(g))}</em>`).join("")}` : "<span>\u2013</span>"}</h1>
      <div class="groups mains">${(p.main || []).map((r) => chip(r, "main", sel.includes(r.group))).join("")}</div>
      <div class="groups addons ${cardioChip ? "four" : ""}">${(p.addon || []).map((r) => chip(r, "addon", sel.includes(r.group))).join("")}${cardioChip}</div>
      ${hints.length ? `<ul class="hints">${hints.map((h) => `<li class="${h.ok ? "ok" : "warn"}">${esc(h.t)}</li>`).join("")}</ul>` : ""}
      ${queue}
      ${this._gymLine(p)}
      ${offPlan && planned.length ? `<button class="link" data-action="suggest">${L("Back to today's plan")}: ${esc(split ? dayName(p.next_day) : planned.map(gname).join(" + "))}</button>` : ""}
    </header>`;
  }

  _renderPlanEdit(p) {
    const pe = this._planEdit;
    const days = wtGet(this._hass, "stats")?.attributes?.target_days;
    const splits = p.splits || {};
    const dayName = (k) => L(DAY_NAMES[k] || title(k));
    const rows = Object.keys(SPLIT_NAMES).filter((k) => k === "rotation" || splits[k]).map((k) => {
      const sp = splits[k] || { fits: [], days: [] };
      const fits = days && sp.fits.includes(days);
      const daysTxt = sp.days.length
        ? sp.days.map(([d, gs]) => `<span><b>${esc(dayName(d))}</b>${gs.length === 1 && gname(gs[0]) === dayName(d) ? "" : ` ${esc(gs.map(gname_).join(", "))}`}</span>`).join("")
        : "";
      return `<button class="split ${pe.split === k ? "on" : ""}" data-action="plan-split" data-k="${k}" aria-pressed="${pe.split === k}">
        <span class="split-top"><b>${esc(L(SPLIT_NAMES[k]))}</b>${fits ? `<i>${L("fits your {n} days", { n: days })}</i>` : ""}</span>
        <small>${esc(L(SPLIT_ABOUT[k]))}</small>
        ${daysTxt ? `<span class="split-days">${daysTxt}</span>` : ""}
      </button>`;
    }).join("");
    const goals = Object.keys(GOAL_NAMES).map((k) => {
      const g = (p.goals || {})[k];
      const sub = g ? `${g.sets}\u00d7${g.reps} \u00b7 ${mmss(g.rest)} ${L("rest")}` : L(GOAL_ABOUT.own);
      return `<button class="goal ${pe.goal === k ? "on" : ""}" data-action="plan-goal" data-k="${k}" aria-pressed="${pe.goal === k}">
        <b>${esc(L(GOAL_NAMES[k]))}</b><small>${esc(sub)}</small></button>`;
    }).join("");
    return `<div class="planbox">
      <p class="planbox-h">${L("Training plan")}</p>
      <p class="hint small">${L("The plan rolls on: whenever you go, the next day in line is up. Skip a day and nothing is lost.")}</p>
      <div class="splits">${rows}</div>
      <p class="planbox-h">${L("Goal")}</p>
      <div class="goals">${goals}</div>
      <div class="planbox-act"><button class="add-btn" data-action="plan-save">${L("Use this plan")}</button>
        <button class="link quiet" data-action="plan-open">${L("Cancel")}</button></div>
    </div>`;
  }

  _gymLine(p) {
    const v = p.gym_visit;
    if (v && v.start) {
      const start = new Date(v.start);
      const mins = Math.max(0, Math.round((Date.now() - start.getTime()) / 60000));
      const hhmm = v.start.slice(11, 16);
      return `<p class="gym"><i></i>${L("At the gym since {t}", { t: hhmm })} \u00b7 ${mins} min
        <button class="link quiet" data-action="gym-end">${L("End visit")}</button></p>`;
    }
    return `<p class="gym off">${p.gym_tracking ? L("Not at the gym") : L("Gym time not tracked by location")}
      <button class="link quiet" data-action="gym-start">${L("Start a visit")}</button></p>`;
  }

  _renderExercises(view, sel) {
    const cards = view.attributes.cards || [];
    const current = this._pendingEx || sel?.state;
    const groups = view.attributes.groups || [];
    const rows = groups.map((g) => {
      const list = cards.filter((c) => c.group === g);
      if (!list.length) return "";
      return `<div class="ex-group">
        <h3>${esc(gname(g))}</h3>
        <div class="ex-row">${list.map((c) => {
          const a = ACTIONS[c.suggestion.action] || ACTIONS.hold;
          const done = c.today_done;
          return `<button class="exc ${c.name === current ? "on" : ""} ${done ? "done" : ""}" data-action="ex" data-name="${esc(c.name)}">
            <i class="pip ${a.cls}"></i>${esc(c.name)}${done ? `<b>${done}</b>` : ""}</button>`;
        }).join("")}</div></div>`;
    }).join("");
    const c = wtGet(this._hass, "cardio")?.attributes;
    const cardioRow = this._showCardio() ? `<div class="ex-group">
        <h3>${L("Cardio")}</h3>
        <div class="ex-row">${c.activities.map((a) => {
          const n = (c.today || []).filter((x) => x.activity === a.key).length;
          return `<button class="exc ${this._cardio === a.key ? "on" : ""} ${n ? "done" : ""}" data-action="cardio-pick" data-k="${a.key}">
            ${esc(aname(a.key))}${n ? `<b>${n}</b>` : ""}</button>`;
        }).join("")}</div></div>` : "";
    return `<nav class="exercises" aria-label="${L("Exercises")}">${rows || (cardioRow ? "" : `<p class="hint">${L("No exercises in these groups yet. Add one under Manage exercises.")}</p>`)}${cardioRow}</nav>`;
  }

  _renderLog(sel) {
    const a = sel.attributes;
    const s = a.suggestion || {};
    const act = ACTIONS[s.action] || ACTIONS.hold;
    const today = a.today || [];
    const target = a.target_sets || 3;
    const next = today.length + 1;
    const bw = Number(this._w) === 0;

    const warmups = today.filter((t) => t.kind === "warmup");
    const work = today.filter((t) => t.kind !== "warmup");
    const plates = warmups.map((t) => `<li class="plate warm" title="${L("Warm-up: {r} reps \u00d7 {w} kg", { r: t.reps, w: num(t.weight) })}">
        <b>W</b><small>${t.reps}\u00d7${t.weight ? num(t.weight) : "bw"}</small></li>`);
    for (let i = 0; i < Math.max(target, work.length); i++) {
      const t = work[i];
      plates.push(t
        ? `<li class="plate filled" title="${L("{r} reps \u00d7 {w} kg", { r: t.reps, w: num(t.weight) })}${t.rpe ? `, RPE ${num(t.rpe)}` : ""}">
             <b>${t.reps}</b><small>${t.weight ? num(t.weight) : "bw"}${t.rpe ? ` @${num(t.rpe)}` : ""}</small></li>`
        : `<li class="plate" aria-label="${L("Set {n} to do", { n: i + 1 })}"><small>${i + 1}</small></li>`);
    }
    const nextWork = work.length + 1;

    const missingRpe = work.some((t) => t.rpe == null);

    const pr = a.pr;
    const prBanner = pr && String(pr.set_id) !== String(this._prSeen) && pr.day === (a.log_day || localISO(0))
      ? `<div class="pr" role="status">
          <div><strong>${L("New record")}</strong>
          ${pr.records.map((r) => `<span>${esc(L(r.label))}: <b>${num(r.value)}${r.type === "reps" ? ` ${L("reps")}` : " kg"}</b> <small>(${L("was {v}", { v: num(r.previous) })})</small></span>`).join("")}</div>
          <button class="link" data-action="pr-ok" data-id="${pr.set_id}">${L("Nice")}</button>
        </div>`
      : "";
    if (prBanner && this._prHaptic !== pr.set_id) { this._prHaptic = pr.set_id; this._haptic("heavy"); }

    const note = a.note || "";
    const noteBlock = this._noteEdit
      ? `<div class="note edit">
          <textarea id="note-in" rows="2" maxlength="500" placeholder="${L("Seat height, grip, which machine\u2026")}">${esc(note)}</textarea>
          <div><button class="link" data-action="note-save">${L("Save note")}</button><button class="link quiet" data-action="note-cancel">${L("Cancel")}</button></div>
        </div>`
      : note
        ? `<button class="note" data-action="note-edit" aria-label="${L("Edit note")}"><span>${esc(note)}</span></button>`
        : `<button class="note empty" data-action="note-edit">${L("Add a note (seat height, grip\u2026)")}</button>`;

    const logDay = a.log_day || null;
    const yest = localISO(-1);
    const dayPicker = logDay
      ? `<div class="logday past"><p><strong>${L("Logging for {d}", { d: esc(fmtDayLong(logDay)) })}</strong><span>${L("Sets you log now are saved to that day.")}</span></p>
           <button class="link" data-action="day" data-d="today">${L("Back to today")}</button></div>`
      : "";
    return `<section class="log">
      ${dayPicker}
      ${prBanner}
      <div class="exhead"><h2>${esc(sel.state)}</h2>${this._renderDemoThumb(sel)}</div>
      ${this._renderDemoPanel(sel)}
      ${noteBlock}
      <p class="advice ${act.cls}">
        <strong>${esc(s.action === "start" && !s.weight ? act.verb(0) : act.verb(num(s.weight)))}</strong>
        <span class="for">${L("for {n} reps", { n: esc(s.reps ?? 15) })}</span>
        <span class="why">${esc(L(s.reason || ""))}</span>
      </p>

      <div class="steppers">
        <div class="stepper">
          <button data-action="w-" aria-label="${L("Less weight")}">\u2212</button>
          <label><input id="w" inputmode="decimal" value="${esc(num(this._w))}" aria-label="${L("Weight in kg")}"><span>${bw ? L("kg \u00b7 bodyweight") : "kg"}</span></label>
          <button data-action="w+" aria-label="${L("More weight")}">+</button>
        </div>
        <div class="stepper reps">
          <button data-action="r-" aria-label="${L("Fewer reps")}">\u2212</button>
          <label><input id="r" inputmode="numeric" value="${esc(this._r)}" aria-label="${L("Reps")}"><span>${L("reps")}</span></label>
          <button data-action="r+" aria-label="${L("More reps")}">+</button>
        </div>
      </div>

      <div class="setkind">
        <button class="chip ${this._warm ? "on" : ""}" data-action="warm" aria-pressed="${!!this._warm}">${L("Warm-up set")}</button>
        <span>${this._warm ? L("Not counted in advice, records or set totals") : ""}</span>
      </div>

      <div class="rpe" role="group" aria-label="${L("How hard was it (RPE)")}">
        <span>${L("How hard?")}</span>
        ${RPES.map((v) => `<button class="${this._rpe === v ? "on" : ""}" data-action="rpe" data-v="${v}" aria-pressed="${this._rpe === v}">${v}</button>`).join("")}
      </div>

      <button class="log-btn ${this._flash && !this._flash.startsWith(L("Couldn't log the set: {e}", { e: "" })) ? "ok" : ""}" data-action="log" ${this._busy ? "disabled" : ""}>
        ${this._flash ? esc(this._flash) : this._warm ? L("Log warm-up") : L("Log set {n}", { n: nextWork })}
      </button>
      ${this._renderRest(sel)}

      <div class="sets">
        <ol class="plates">${plates.join("")}</ol>
        <div class="set-tools">
          ${this._rpe && work.length ? `<button class="link" data-action="rpeall">${L(missingRpe ? "Use RPE {r} for today's sets without one" : "Use RPE {r} for all of today's sets", { r: this._rpe })}</button>` : ""}
          ${today.length ? `<button class="link quiet" data-action="undo">${L("Undo last set")}</button>` : ""}
        </div>
      </div>
    </section>`;
  }

  _renderCardio() {
    const c = wtGet(this._hass, "cardio").attributes;
    const key = this._cardio;
    const act = c.activities.find((a) => a.key === key) || { key, distance: false, level: null };
    const last = (c.last || {})[key];
    if (!this._cardioForm) {
      this._cardioForm = {
        minutes: last ? last.minutes : 20, distance: last?.distance ?? "", level: last?.level ?? "", kcal: "", hr: "",
      };
    }
    const f = this._cardioForm;
    const step = (field, label, d, unit, mode = "decimal") => `<div class="stepper">
        <button data-action="c-step" data-f="${field}" data-d="${-d}" aria-label="${L("Less")}">\u2212</button>
        <label><input data-cf="${field}" inputmode="${mode}" value="${esc(num(f[field]))}" aria-label="${esc(label)}"><span>${esc(unit)}</span></label>
        <button data-action="c-step" data-f="${field}" data-d="${d}" aria-label="${L("More")}">+</button>
      </div>`;
    const levelLbl = act.level === "incline" ? L("% incline") : L("level");
    const today = (c.today || []);
    const pct = Math.min(100, Math.round((c.week_minutes / (c.target || 150)) * 100));
    return `<section class="log cardio">
      <div class="exhead"><h2>${esc(aname(key))}</h2></div>
      <p class="advice ${last ? "stay" : "new"}">
        ${last ? `<strong>${L("Last time")}</strong> <span class="for">${esc(fmtDayLong(last.day))}</span>
          <span class="why">${esc(cardioLine({ ...last, activity: key }))}</span>`
          : `<strong>${L("First time")}</strong><span class="why">${L("Log how long you did it; distance and the rest are optional.")}</span>`}
      </p>
      <div class="steppers ${act.distance ? "" : "one"}">
        ${step("minutes", L("Minutes"), 5, "min", "numeric")}
        ${act.distance ? step("distance", L("Distance"), key === "swim" ? 0.1 : 0.5, "km") : ""}
      </div>
      ${act.level ? `<div class="steppers one">${step("level", levelLbl, act.level === "incline" ? 0.5 : 1, levelLbl)}</div>` : ""}
      <button class="link quiet" data-action="c-more" aria-expanded="${!!this._cardioMore}">${this._cardioMore ? L("Fewer details") : L("Calories and heart rate")}</button>
      ${this._cardioMore ? `<div class="form cform">
        <label>${L("Calories")}<input data-cf="kcal" inputmode="numeric" value="${esc(f.kcal)}" placeholder="${L("kcal")}"></label>
        <label>${L("Average heart rate")}<input data-cf="hr" inputmode="numeric" value="${esc(f.hr)}" placeholder="${L("bpm")}"></label>
      </div>` : ""}
      <button class="log-btn ${this._flash && !this._flash.startsWith(L("Couldn't log it: {e}", { e: "" })) ? "ok" : ""}" data-action="c-log" ${this._busy ? "disabled" : ""}>
        ${this._flash ? esc(this._flash) : L("Log {m} min", { m: num(f.minutes) || 0 })}
      </button>
      <div class="cweek">
        <div class="cweek-top"><b>${c.week_minutes}</b><span>${L("of {t} min cardio this week", { t: c.target || 150 })}</span></div>
        <div class="rest-bar"><i style="transform:scaleX(${pct / 100})"></i></div>
      </div>
      ${today.length ? `<ul class="ctoday">${today.map((x) => `<li><span><b>${esc(aname(x.activity))}</b> ${esc(cardioLine(x))}</span>
          <button class="link quiet" data-action="c-del" data-id="${x.id}" aria-label="${L("Delete")}">\u2715</button></li>`).join("")}</ul>` : ""}
    </section>`;
  }

  _renderHistory(sel) {
    const a = sel.attributes;
    const series = a.series || [];
    const hist = a.history || [];
    if (!hist.length) {
      return `<section class="hist"><p class="hint">${L("No history yet for {ex}. Your first logged session sets the baseline.", { ex: esc(sel.state) })}</p></section>`;
    }
    let spark = "";
    if (series.length >= 2) {
      const vals = series.map((p) => p.strength);
      const lo = Math.min(...vals), hi = Math.max(...vals), W = 140, H = 40, pad = 4;
      const x = (i) => pad + (i * (W - 2 * pad)) / (vals.length - 1);
      const y = (v) => (hi === lo ? H / 2 : H - pad - ((v - lo) * (H - 2 * pad)) / (hi - lo));
      const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
      spark = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${L("Estimated max over the last {n} sessions", { n: vals.length })}">
        <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${x(vals.length - 1)}" cy="${y(vals[vals.length - 1])}" r="3.5" class="last"/></svg>`;
    }
    const tr = a.trend;
    const trTxt = tr == null ? "" : `<span class="${tr > 0 ? "pos" : tr < 0 ? "neg" : ""}">${L("{p}% vs last session", { p: (tr > 0 ? "+" : "") + tr })}</span>`;

    return `<section class="hist">
      <div class="trend">
        <div><b>${num(a.strength)} kg</b><span>${L("estimated max")}</span>${trTxt}</div>
        ${spark}
      </div>
      <ol class="sessions">${hist.map((h) => {
        const i = h.indexOf(" \u00b7 ");
        return `<li><time>${esc(i > 0 ? trDate(h.slice(0, i)) : "")}</time><span>${esc(L(i > 0 ? h.slice(i + 3) : h))}</span></li>`;
      }).join("")}</ol>
    </section>`;
  }

  _renderManage(plan, sel) {
    const p = plan.attributes;
    const groups = [...(p.main || []), ...(p.addon || [])].map((r) => r.group);
    const cardioOk = !!wtGet(this._hass, "cardio")?.attributes?.activities;
    const isCardio = cardioOk && this._newGroup === "__cardio";
    if (!isCardio && (!this._newGroup || !groups.includes(this._newGroup))) this._newGroup = groups[0] || "";
    const steps = ["1", "2", "2.5", "4", "5", "10"];
    if (!steps.includes(this._newStep)) steps.push(this._newStep);
    const lib = WT.integration(this._hass);
    const picked = this._newDemo
      ? `<div class="picked">${demoAnim(this._newDemo, "mini")}<span>${L("Demo from the library")}</span>
           <button class="link quiet" data-action="new-demo-clear">${L("Remove")}</button></div>` : "";
    return `<details class="manage" ${this._manageOpen ? "open" : ""}>
      <summary>${L("Manage exercises")}</summary>
      ${lib && this._picker?.mode === "add" ? this._renderPicker()
        : lib && !isCardio ? `<button class="lib-btn" data-action="lib-open">${L("Search the exercise library")}</button>` : ""}
      ${picked}
      <div class="form">
        <label class="f-name">${L("Name")}<input id="new-name" value="${esc(this._newName)}" placeholder="${L("e.g. Cable fly")}" autocomplete="off"></label>
        <label>${L("Muscle group")}<select id="new-group">${groups.map((g) => `<option value="${esc(g)}" ${g === this._newGroup ? "selected" : ""}>${esc(gname(g))}</option>`).join("")}${cardioOk ? `<option value="__cardio" ${isCardio ? "selected" : ""}>${L("Cardio")}</option>` : ""}</select></label>
        ${isCardio ? `<label>${L("Level or incline")}<select id="new-level">
            <option value="" ${!this._newLevel ? "selected" : ""}>${L("None")}</option>
            <option value="level" ${this._newLevel === "level" ? "selected" : ""}>${L("Level")}</option>
            <option value="incline" ${this._newLevel === "incline" ? "selected" : ""}>${L("Incline (%)")}</option></select></label>
          <label class="f-check"><input id="new-dist" type="checkbox" ${this._newDist ? "checked" : ""}> ${L("Has a distance (km)")}</label>`
        : `<label>${L("Weight step")}<select id="new-step">${steps.map((s) => `<option value="${s}" ${s === this._newStep ? "selected" : ""}>${s} kg</option>`).join("")}</select></label>`}
        <button class="add-btn" data-action="add">${isCardio ? L("Add cardio activity") : L("Add exercise")}</button>
      </div>
      ${this._flashAdd ? `<p class="hint">${esc(this._flashAdd)}</p>` : ""}
      ${this._cardio && this._showCardio() ? `<button class="link quiet" data-action="hide-cardio">${L("Hide {ex} from the lists", { ex: esc(aname(this._cardio)) })}</button>`
        : sel && sel.state !== "none" ? `<button class="link quiet" data-action="hide">${L("Hide {ex} from the lists", { ex: esc(sel.state) })}</button>` : ""}
    </details>`;
  }
}

const CSS = `
:host {
  /* design tokens shared with the home dashboard */
  --bg: #141a22; --surface: #1c2430; --surface-2: #232d3b; --line: #2a3442;
  --text: #e6eaf0; --muted: #8a96a8; --faint: #5d6878;
  --lamp: #f2b544; --lamp-soft: rgba(242,181,68,.16);
  --presence: #5cc8b4; --alert: #f0605a; --night: #7c83f2; --guest: #64a7f0;
  --display: "Space Grotesk", var(--ha-font-family-body, system-ui), sans-serif;
  --body: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, system-ui)), sans-serif;
  --r-lg: 20px; --r-md: 14px; --r-sm: 10px;
  /* the tracker's roles, mapped onto them */
  --wc-ink: var(--text);
  --wc-mute: var(--muted);
  --wc-faint: var(--faint);
  --wc-line: var(--line);
  --wc-bg: var(--surface);
  --wc-sunk: var(--surface-2);
  --plate-green: var(--presence);
  --plate-yellow: var(--lamp);
  --plate-blue: var(--guest);
  --plate-steel: var(--faint);
  --wc-num: var(--display);
  --wc-fill: var(--lamp);
  --wc-on-fill: #1b1406;
  --wc-sel-bg: var(--lamp-soft);
  --wc-sel-fg: var(--text);
  --wc-sel-line: var(--lamp);
  --wc-link: var(--lamp);
  --wc-pr-bg: rgba(92,200,180,.14);
  --wc-pr-head: var(--presence);
  display: block; color: var(--text); font-family: var(--body);
}
* { box-sizing: border-box; }
ha-card { overflow: hidden; }
.wc { padding: 20px 18px 8px; color: var(--wc-ink); font-size: 15px; line-height: 1.4; }
button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible {
  outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 2px;
}
.hint { color: var(--wc-mute); margin: 8px 0 16px; }
.empty .big { font: 600 24px/1 var(--wc-num); margin: 0 0 8px; }

/* ---- day header ---- */
.day h1 { margin: 0 0 14px; font: 600 37px/0.95 var(--wc-num); letter-spacing: .005em; }
.day h1 em { font-style: normal; font-weight: 600; color: var(--wc-mute); font-size: .62em; margin-left: .35em; }
.groups { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
.g {
  display: inline-flex; align-items: baseline; gap: 6px;
  padding: 7px 12px; border-radius: 999px; border: 1px solid var(--wc-line); background: none;
}
.g small { color: var(--wc-mute); font-size: 12px; font-variant-numeric: tabular-nums; }
.g.due { border-color: color-mix(in srgb, var(--wc-ink) 55%, transparent); }
.g.on { background: var(--wc-sel-bg); color: var(--wc-sel-fg); border-color: var(--wc-sel-line); }
.g.on small { color: color-mix(in srgb, var(--wc-sel-fg) 70%, transparent); }
.mains, .addons { display: grid; gap: 6px; }
.mains { grid-template-columns: repeat(4, 1fr); }
.addons { grid-template-columns: repeat(3, 1fr); }
.mains .g, .addons .g { flex-direction: column; align-items: center; gap: 0; padding: 8px 2px; font-size: 14px; border-radius: 12px; min-width: 0; }
.mains .g span, .addons .g span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.addons .g { padding: 6px 4px; font-size: 14px; }
.link { background: none; border: 0; padding: 6px 0; color: var(--wc-link); text-align: left; }
.link.quiet { color: var(--wc-mute); }

/* ---- exercise picker ---- */
.exercises { margin: 18px -18px 0; padding: 14px 18px 4px; border-top: 1px solid var(--wc-line); }
.ex-group h3 { margin: 0 0 6px; font-size: 13px; font-weight: 500; color: var(--wc-mute); }
.ex-row { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 12px; scrollbar-width: none; }
.ex-row::-webkit-scrollbar { display: none; }
.exc {
  flex: none; display: inline-flex; align-items: center; gap: 7px;
  padding: 9px 12px; border-radius: 10px; border: 1px solid var(--wc-line); background: none; white-space: nowrap;
}
.exc.on { border-color: var(--wc-sel-line); box-shadow: inset 0 0 0 1px var(--wc-sel-line); background: var(--wc-sunk); font-weight: 600; }
.exc b { font: 600 12px/1 var(--wc-num); background: var(--wc-fill); color: var(--wc-on-fill); border-radius: 999px; padding: 3px 6px 2px; }
.pip { width: 8px; height: 8px; border-radius: 50%; background: var(--plate-steel); flex: none; }
.pip.up { background: var(--plate-green); } .pip.stay { background: var(--plate-yellow); } .pip.down { background: var(--plate-blue); }

/* ---- notes, warm-up, PR, gym ---- */
.note { display: block; width: 100%; text-align: left; margin: -2px 0 12px; padding: 8px 10px; border-radius: 10px;
  border: 0; background: var(--wc-sunk); font-size: 14px; color: var(--wc-ink); white-space: pre-wrap; }
.note.empty { background: none; padding: 0; color: var(--wc-mute); font-size: 13px; }
.note.edit { padding: 0; background: none; }
.note textarea { width: 100%; font: inherit; font-size: 16px; color: var(--wc-ink); background: var(--wc-sunk);
  border: 1px solid var(--wc-line); border-radius: 10px; padding: 8px 10px; resize: vertical; }
.note.edit div { display: flex; gap: 16px; }
.setkind { display: flex; align-items: center; gap: 10px; margin: 12px 0 0; font-size: 12px; color: var(--wc-mute); }
.setkind .chip.on { background: var(--plate-yellow); border-color: var(--plate-yellow); color: #1d1f21; font-weight: 600; }
.plate.warm { border: 2px solid var(--plate-yellow); width: 42px; height: 42px; }
.plate.warm b { font-size: 15px; color: var(--wc-ink); }
.pr { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: -6px -18px 16px;
  padding: 12px 18px; background: var(--wc-pr-bg); border-left: 4px solid var(--plate-green);
  animation: prIn .5s ease-out; }
.pr strong { display: block; font: 600 20px/1 var(--wc-num); margin-bottom: 4px; color: var(--wc-pr-head); }
.pr span { display: block; font-size: 14px; }
.pr small { color: var(--wc-mute); }
@keyframes prIn { from { transform: translateY(-6px); opacity: 0; } to { transform: none; opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .pr { animation: none; } }
.gym { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 10px 0 0; font-size: 13px; }
.gym i { width: 8px; height: 8px; border-radius: 50%; background: var(--plate-green); box-shadow: 0 0 0 3px color-mix(in srgb, var(--plate-green) 25%, transparent); }
.gym.off { color: var(--wc-mute); }
.gym .link { padding: 0; margin-left: auto; font-size: 13px; }

/* ---- log day ---- */
.logday { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px;
  margin: -6px 0 14px; font-size: 13px; color: var(--wc-mute); }
.logday.past { margin: -6px -18px 16px; padding: 12px 18px; background: color-mix(in srgb, var(--plate-yellow) 16%, transparent);
  border-left: 4px solid var(--plate-yellow); color: var(--wc-ink); }
.logday p { margin: 0; display: flex; flex-direction: column; }
.logday p strong { font-size: 15px; }
.logday p span { color: var(--wc-mute); }
.logday-opts { display: flex; gap: 6px; margin-left: auto; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px; border-radius: 999px;
  border: 1px solid var(--wc-line); background: none; font-size: 13px; color: var(--wc-ink); position: relative; cursor: pointer; }
.chip.date input { position: absolute; inset: 0; opacity: 0; width: 100%; cursor: pointer; }
.chip.date input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; }

/* ---- logging ---- */
.log { margin: 4px -18px 0; padding: 18px 18px 6px; border-top: 1px solid var(--wc-line); }
.log h2 { margin: 0 0 8px; font-size: 20px; font-weight: 600; }
.advice { margin: 0 0 18px; padding-left: 12px; border-left: 4px solid var(--plate-steel); }
.advice.up { border-color: var(--plate-green); } .advice.stay { border-color: var(--plate-yellow); } .advice.down { border-color: var(--plate-blue); }
.advice strong { font-size: 17px; }
.advice .for { color: var(--wc-mute); margin-left: 4px; }
.advice .why { display: block; color: var(--wc-mute); font-size: 14px; margin-top: 2px; }

.steppers { display: grid; grid-template-columns: 1.25fr 1fr; gap: 10px; }
.stepper { display: flex; align-items: stretch; border-radius: 14px; background: var(--wc-sunk); }
.stepper > button { flex: none; width: 44px; border: 0; background: none; font-size: 26px; font-weight: 300; }
.stepper > button:active { background: color-mix(in srgb, var(--wc-ink) 10%, transparent); }
.stepper label { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; padding: 8px 0 8px; }
.stepper input {
  width: 100%; border: 0; background: none; text-align: center; color: var(--wc-ink);
  font: 600 44px/1 var(--wc-num); font-variant-numeric: tabular-nums; padding: 0;
}
.stepper input:focus { outline: none; }
.stepper label span { font-size: 12px; color: var(--wc-mute); margin-top: 2px; }

.rpe { display: flex; align-items: center; gap: 4px; margin: 14px 0; overflow-x: auto; scrollbar-width: none; }
.rpe::-webkit-scrollbar { display: none; }
.rpe span { color: var(--wc-mute); font-size: 13px; margin-right: 4px; flex: none; }
.rpe button {
  flex: none; min-width: 38px; height: 36px; padding: 0 6px; border-radius: 8px;
  border: 1px solid var(--wc-line); background: none; font: 600 18px/1 var(--wc-num);
}
.rpe button.on { background: var(--wc-fill); color: var(--wc-on-fill); border-color: var(--wc-fill); }

.log-btn {
  display: block; width: 100%; height: 58px; border: 0; border-radius: 14px;
  background: var(--wc-fill); color: var(--wc-on-fill); font: 600 22px/1 var(--wc-num); letter-spacing: .01em;
  transition: background-color .25s;
}
.log-btn:active { transform: translateY(1px); }
.log-btn:disabled { opacity: .6; }
.log-btn.ok { background: var(--plate-green); color: #fff; }

.sets { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 14px 0 6px; }
.plates { list-style: none; display: flex; gap: 8px; margin: 0; padding: 0; }
.plate {
  width: 50px; height: 50px; border-radius: 50%; border: 2px dashed var(--wc-line);
  display: flex; flex-direction: column; align-items: center; justify-content: center; color: var(--wc-mute);
}
.plate.filled { border: 0; background: var(--wc-fill); color: var(--wc-on-fill);
  box-shadow: inset 0 0 0 4px var(--wc-bg), inset 0 0 0 5px color-mix(in srgb, var(--wc-bg) 35%, transparent); }
.plate b { font: 600 17px/1 var(--wc-num); }
.plate small { font-size: 10px; line-height: 1.1; }
.set-tools { display: flex; flex-direction: column; align-items: flex-end; }

/* ---- history ---- */
.hist { margin: 8px -18px 0; padding: 14px 18px 8px; border-top: 1px solid var(--wc-line); }
.trend { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.trend div { display: flex; flex-direction: column; }
.trend b { font: 600 25px/1 var(--wc-num); }
.trend span { font-size: 13px; color: var(--wc-mute); }
.trend .pos { color: var(--plate-green); } .trend .neg { color: var(--plate-blue); }
.trend svg { color: var(--wc-mute); flex: none; }
.trend svg .last { fill: var(--wc-ink); }
.sessions { list-style: none; margin: 12px 0 4px; padding: 0; }
.sessions li { display: grid; grid-template-columns: 92px 1fr; gap: 8px; padding: 6px 0; font-size: 14px; }
.sessions li + li { border-top: 1px solid var(--wc-line); }
.sessions time { color: var(--wc-mute); font-variant-numeric: tabular-nums; }

/* ---- manage ---- */
.manage { margin: 6px -18px 0; padding: 12px 18px; border-top: 1px solid var(--wc-line); }
.manage summary { color: var(--wc-mute); cursor: pointer; padding: 4px 0; }
.form { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0 4px; }
.form label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--wc-mute); }
.form .f-name { grid-column: 1 / -1; }
.form input, .form select {
  font: inherit; font-size: 16px; color: var(--wc-ink); background: var(--wc-sunk);
  border: 1px solid transparent; border-radius: 10px; padding: 10px 12px;
}
.add-btn { grid-column: 1 / -1; height: 44px; border-radius: 12px; border: 1px solid var(--wc-ink); background: none; font-weight: 600; }

/* ---- demos ---- */
.exhead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.exhead h2 { flex: 1; min-width: 0; }
.anim { position: relative; aspect-ratio: 3 / 2; overflow: hidden; border-radius: 10px; background: #fff; }
.anim img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.anim img + img { animation: wcFlip 2s ease-in-out infinite; animation-delay: var(--ph, 0ms); }
@keyframes wcFlip { 0%, 42% { opacity: 0; } 50%, 92% { opacity: 1; } 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .anim img + img { animation: none; opacity: 0; } }
.demo-thumb { flex: none; width: 84px; padding: 0; border: 1px solid var(--wc-line); border-radius: 11px; background: none; margin-top: -2px; }
.demo-thumb .anim { border-radius: 10px; }
.demo-thumb.open { border-color: var(--wc-sel-line); box-shadow: inset 0 0 0 1px var(--wc-sel-line); }
.demo-thumb.none { height: 56px; border-style: dashed; color: var(--wc-mute); font-size: 12px; }
.demo-panel { margin: 4px 0 14px; }
.demo-panel .anim.big { max-width: 420px; }
.demo-meta { margin: 10px 0 4px; display: flex; flex-direction: column; }
.demo-meta span { color: var(--wc-mute); font-size: 13px; }
.howto { margin: 6px 0 4px; padding-left: 20px; font-size: 14px; }
.howto li + li { margin-top: 4px; }
.demo-tools { display: flex; gap: 16px; flex-wrap: wrap; }
.picker { margin: 4px 0 14px; padding: 12px; border-radius: 14px; background: var(--wc-sunk); }
.picker-head { margin: 0 0 8px; font-size: 14px; }
.picker input { width: 100%; font: inherit; font-size: 16px; color: var(--wc-ink); background: var(--wc-bg);
  border: 1px solid var(--wc-line); border-radius: 10px; padding: 10px 12px; }
.lib-groups { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 8px 0; }
.lib-groups::-webkit-scrollbar { display: none; }
.lib-groups .chip { flex: none; }
.chip.on { background: var(--wc-sel-bg); color: var(--wc-sel-fg); border-color: var(--wc-sel-line); }
.lib-list { list-style: none; margin: 0 0 4px; padding: 0; max-height: 340px; overflow-y: auto; }
.lib-list li + li { border-top: 1px solid var(--wc-line); }
.lib-list button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 2px; border: 0; background: none; text-align: left; }
.lib-list img, .lib-list .noimg { flex: none; width: 60px; height: 40px; object-fit: cover; border-radius: 6px; background: #fff; }
.lib-list b { display: block; font-weight: 500; }
.lib-list small { color: var(--wc-mute); font-size: 12px; }
.lib-list .hint { margin: 8px 0; }
.lib-btn { width: 100%; height: 44px; margin: 10px 0 2px; border-radius: 12px; border: 1px solid var(--wc-line); background: var(--wc-sunk); font-weight: 600; }
.picked { display: flex; align-items: center; gap: 10px; margin: 10px 0 0; font-size: 13px; color: var(--wc-mute); }
.picked .anim.mini { width: 60px; flex: none; border-radius: 6px; }
.picked .link { margin-left: auto; }

/* ---- rest timer ---- */
.rest { margin: 8px 0 0; }
.rest > .link { padding: 4px 0; font-size: 13px; }
.rest-menu { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; margin: 4px 0 6px; }
.rest-menu { align-items: stretch; padding: 12px; border-radius: var(--r-md); background: var(--surface-2); }
.rest-menu > .link { align-self: flex-start; }
.rest-h { margin: 4px 0 0; font: 600 14px/1.2 var(--display); }
.rest-opts { display: flex; flex-wrap: wrap; gap: 6px; }
.rest-own { display: flex; gap: 6px; }
.rest-own input { flex: 1; min-width: 0; font: inherit; font-size: 15px; color: var(--text); background: var(--surface);
  border: 1px solid var(--line); border-radius: var(--r-sm); padding: 8px 10px; }
.rest-sw { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; text-align: left;
  padding: 10px 12px; border-radius: var(--r-sm); border: 0; background: var(--surface); color: var(--text); font: inherit; }
.rest-sw span { display: flex; flex-direction: column; gap: 2px; }
.rest-sw b { font-weight: 500; font-size: 15px; }
.rest-sw small { color: var(--muted); font-size: 12px; }
.sw { flex: none; position: relative; width: 44px; height: 26px; border-radius: 13px; background: #3a4456; transition: background .15s; }
.sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; transition: transform .15s; }
.sw.on { background: var(--lamp); }
.sw.on::after { transform: translateX(18px); }
.rest-opts { display: flex; gap: 6px; flex-wrap: wrap; }
.rest.on { margin-top: 10px; padding: 10px 12px 8px; border-radius: 14px; background: var(--wc-sunk); }
.rest-bar { height: 4px; border-radius: 2px; background: var(--wc-line); overflow: hidden; }
.rest-bar i { display: block; height: 100%; background: var(--wc-ink); transform-origin: left; transition: transform .25s linear; }
.rest-row { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.rest-time { font: 600 29px/1 var(--wc-num); font-variant-numeric: tabular-nums; min-width: 2.6em; }
.rest-lbl { flex: 1; min-width: 0; color: var(--wc-mute); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rest.on.over { background: var(--wc-pr-bg); }
.rest.on.over .rest-time { color: var(--wc-pr-head); }
.rest.on.over .rest-lbl { color: var(--wc-ink); font-weight: 600; }

@media (max-width: 380px) {
  .steppers { grid-template-columns: 1fr; }
  .day h1 { font-size: 38px; }
}
@media (prefers-reduced-motion: reduce) { .log-btn { transition: none; } }

/* ======== home-dashboard look ======== */
ha-card { background: none; border: 0; box-shadow: none; border-radius: 0; overflow: visible; color: var(--text); }
.wc { padding: 0; container-type: inline-size; font-family: var(--body); }
.cols { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 20px 18px 10px; min-width: 0; }
@container (min-width: 880px) {
  .cols { grid-template-columns: minmax(320px, .9fr) minmax(380px, 1.1fr); grid-template-areas: "a b" "c b"; grid-template-rows: auto 1fr; align-items: start; }
  .col-a { grid-area: a; } .col-b { grid-area: b; } .col-c { grid-area: c; }
}
.col-b > .log:first-child { margin-top: -20px; border-top: 0; }
.col-b > .hint:first-child { margin: 0 0 10px; }
.col-c { padding-top: 8px; padding-bottom: 8px; }
.col-c > .manage { margin: 0; padding: 0; border-top: 0; }
button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.day h1 { font: 600 38px/1 var(--display); letter-spacing: -.02em; }
.day h1 em { font-family: var(--display); font-weight: 500; }
.g { background: var(--surface-2); border: 1px solid transparent; color: var(--text); }
.mains .g, .addons .g { border-radius: var(--r-md); }
.g small { color: var(--muted); }
.g.due { border-color: #3b4657; }
.g.on { background: var(--lamp-soft); border-color: var(--lamp); color: var(--text); }
.g.on small { color: var(--lamp); }
.g:active, .exc:active, .chip:active, .rpe button:active { transform: scale(.98); }
.link { color: var(--lamp); }
.link.quiet { color: var(--muted); }

.exercises { border-top-color: var(--line); }
.ex-group h3 { color: var(--muted); }
.exc { background: var(--surface-2); border: 1px solid transparent; border-radius: var(--r-sm); min-height: 44px; }
.exc.on { background: var(--lamp-soft); border-color: var(--lamp); box-shadow: none; }
.exc b { background: var(--lamp); color: #1b1406; }

.log { border-top-color: var(--line); }
.log h2 { font-family: var(--display); font-size: 22px; letter-spacing: -.01em; }
.note { background: var(--surface-2); }
.note textarea, .form input, .form select, .picker input {
  background: var(--surface-2); border: 1px solid var(--line); color: var(--text); }
.picker input { background: var(--surface); }
.stepper { background: var(--surface-2); border-radius: var(--r-md); }
.stepper > button { color: var(--muted); }
.stepper input { font: 500 46px/1 var(--display); letter-spacing: -.03em; }
.rpe button { border-color: var(--line); background: var(--surface-2); font: 500 16px/1 var(--display); color: var(--text); }
.rpe button.on { background: var(--lamp); border-color: var(--lamp); color: #1b1406; font-weight: 600; }
.log-btn { background: var(--lamp); color: #1b1406; font: 600 22px/1 var(--display); letter-spacing: -.01em; border-radius: var(--r-md); }
.log-btn.ok { background: var(--presence); color: #0c1d1a; }
.plate { border-color: #3b4657; }
.plate.filled { background: var(--lamp); color: #1b1406; box-shadow: inset 0 0 0 3px var(--surface), inset 0 0 0 4px rgba(242,181,68,.4); }
.plate b { font: 600 17px/1 var(--display); }
.plate.warm { border-color: var(--lamp); }
.setkind .chip.on { background: var(--lamp); border-color: var(--lamp); color: #1b1406; }
.chip { background: var(--surface-2); border-color: transparent; color: var(--text); }
.chip.on { background: var(--lamp-soft); border-color: var(--lamp); color: var(--text); }
.pr { background: rgba(92,200,180,.14); border-left-color: var(--presence); }
.pr strong { font: 600 20px/1 var(--display); color: var(--presence); }
.logday.past { background: var(--lamp-soft); border-left-color: var(--lamp); }

.hist { border-top-color: var(--line); }
.trend b { font: 600 28px/1 var(--display); letter-spacing: -.02em; }
.trend .pos { color: var(--presence); } .trend .neg { color: var(--guest); }
.trend svg { color: var(--lamp); }
.trend svg .last { fill: var(--lamp); }
.sessions li + li { border-top-color: var(--line); }

.manage summary { color: var(--muted); }
.add-btn, .lib-btn { background: var(--surface-2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-md); }
.demo-thumb { border-color: var(--line); background: var(--surface-2); }
.demo-thumb.open { border-color: var(--lamp); box-shadow: none; }
.picker { background: var(--surface-2); border-radius: var(--r-md); }
.lib-list li + li { border-top-color: var(--line); }
.rest.on { background: var(--surface-2); border-radius: var(--r-md); }
.rest-bar { background: var(--line); }
.rest-bar i { background: var(--lamp); }
.rest-time { font: 600 32px/1 var(--display); letter-spacing: -.02em; }
.rest.on.over { background: rgba(92,200,180,.14); }
.rest.on .chip { background: var(--surface); }
.picker .chip { background: var(--surface); }
.rest.on.over .rest-time { color: var(--presence); }

/* ---- plan, hints, cardio ---- */
.planline { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: -6px 0 6px; font-size: 13px; color: var(--muted); }
.planline b { color: var(--lamp); font-weight: 600; }
.planline .link { padding: 4px 0; flex: none; }
.planbox { margin: 4px 0 16px; padding: 14px; border-radius: var(--r-md); background: var(--surface-2); }
.planbox-h { margin: 0 0 6px; font: 600 15px/1.2 var(--display); }
.planbox-h + .hint.small, .hint.small { font-size: 13px; margin: 0 0 10px; }
.splits { display: grid; gap: 6px; margin-bottom: 14px; }
@container (min-width: 560px) { .splits { grid-template-columns: 1fr 1fr; } }
.split, .goal { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; text-align: left; padding: 10px 12px;
  border-radius: var(--r-sm); border: 1px solid transparent; background: var(--surface); color: var(--text); }
.split.on, .goal.on { border-color: var(--lamp); background: var(--lamp-soft); }
.split-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 100%; }
.split-top i { font-style: normal; font-size: 11px; color: var(--presence); white-space: nowrap; }
.split small, .goal small { color: var(--muted); font-size: 12px; }
.split-days { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: 12px; color: var(--muted); }
.split-days b { color: var(--text); font-weight: 500; }
.goals { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.planbox-act { display: flex; align-items: center; gap: 16px; margin-top: 12px; }
.planbox-act .add-btn { flex: 1; background: var(--lamp); color: #1b1406; border-color: var(--lamp); }
.hints { list-style: none; margin: 8px 0 2px; padding: 0; display: grid; gap: 4px; }
.hints li { position: relative; padding: 0 0 0 16px; font-size: 13px; color: var(--muted); line-height: 1.35; }
.hints li::before { content: ""; position: absolute; left: 2px; top: .45em; width: 7px; height: 7px; border-radius: 50%; }
.hints li.warn::before { background: var(--lamp); }
.hints li.warn { color: var(--text); }
.hints li.ok::before { background: var(--presence); }
.queue { margin: 6px 0 0; font-size: 13px; color: var(--muted); }
.addons.four { grid-template-columns: repeat(4, 1fr); }
.g.cardio { border-style: dashed; border-color: #3b4657; }
.g.cardio.on { border-style: solid; border-color: var(--presence); background: rgba(92,200,180,.14); }
.g.cardio.on small { color: var(--presence); }
.steppers.one { grid-template-columns: 1fr; margin-top: 10px; }
.cardio .log-btn { margin-top: 12px; }
.cardio .stepper input { font-size: 38px; }
.cardio .stepper > button { width: 38px; }
.cardio > .link { font-size: 13px; padding: 10px 0 0; }
.cform { margin: 8px 0 0; }
.form .f-check { grid-column: 1 / -1; flex-direction: row; align-items: center; gap: 8px; color: var(--text); font-size: 15px; }
.form .f-check input { width: 20px; height: 20px; accent-color: var(--lamp); }
.cform label { min-width: 0; }
.cform input { min-width: 0; width: 100%; }
.cweek { margin: 16px 0 6px; }
.cweek-top { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; }
.cweek-top b { font: 600 24px/1 var(--display); }
.cweek-top span { font-size: 13px; color: var(--muted); }
.cweek .rest-bar i { background: var(--presence); }
.ctoday { list-style: none; margin: 10px 0 4px; padding: 0; }
.ctoday li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; font-size: 14px; }
.ctoday li + li { border-top: 1px solid var(--line); }
.ctoday span { color: var(--muted); }
.ctoday b { color: var(--text); font-weight: 500; margin-right: 4px; }
`;

if (!customElements.get("workout-card")) customElements.define("workout-card", WorkoutCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "workout-card")) window.customCards.push({
  type: "workout-card",
  name: "Workout card",
  description: "Log sets and see progression advice from the pyscript workout tracker.",
});

/* ======================================================================
 * workout-overview-card: weekly overview and progression charts.
 *   type: custom:workout-overview-card
 * Reads pyscript.workout_stats.
 * ==================================================================== */

const SEQ = {
  // one-hue blue ramp, 4 bins; dark mode steps chosen for the dark surface
  light: ["#cde2fb", "#86b6ef", "#3987e5", "#1c5cab"],
  dark: ["#104281", "#256abf", "#5598e7", "#9ec5f4"],
};
const SERIES = {
  light: { weight: "#2a78d6", max: "#eb6834" },
  dark: { weight: "#3987e5", max: "#d95926" },
};
// categorical slots in validated order (light / dark steps of the same hues)
const CATS = {
  light: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"],
  dark: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"],
};
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const DOW_NL = ["ma", "di", "wo", "do", "vr", "za", "zo"];
const MONTHS_NL = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const mon = (i) => (nl() ? MONTHS_NL : MONTHS)[i];
const dow = (i) => (nl() ? DOW_NL : DOW)[i];
const fmtDay = (s) => { const d = pd(s); return `${d.getDate()} ${mon(d.getMonth())}`; };
const fmtDayLong = (s) => { const d = pd(s); return `${dow((d.getDay() + 6) % 7)} ${d.getDate()} ${mon(d.getMonth())}`; };
/** "Mon 12 Oct" from the server, in the page's language. */
const trDate = (s) => (nl() ? String(s).replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/, (m) => DOW_NL[DOW.indexOf(m)])
  .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/, (m) => MONTHS_NL[MONTHS.indexOf(m)]) : s);
const locale = () => (nl() ? "nl-NL" : undefined);
const bin = (n) => (n <= 0 ? -1 : n <= 8 ? 0 : n <= 15 ? 1 : n <= 22 ? 2 : 3);

class WorkoutOverviewCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._ex = null;
    loadFont();
    this._ro = new ResizeObserver(() => {
      const w = Math.round(this.getBoundingClientRect().width);
      if (w && w !== this._w) { this._w = w; this._render(); }
    });
    this.shadowRoot.addEventListener("change", (e) => {
      const t = e.target;
      if (t.id === "ex-pick") { this._ex = t.value; this._render(); return; }
      if (t.id === "grp-pick") { this._grp = t.value; this._ex = null; this._render(); return; }
      if (t.dataset.f) this._saveRow(t.closest("tr"));
      if (t.id === "add-ex" && t.value) this._addSet(t.value);
      if (t.id === "b-metric") { this._bodyMetric = t.value; this._bodyMsg = ""; this._render(); }
    });
    this.shadowRoot.addEventListener("click", (e) => this._onAct(e));
    this.shadowRoot.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.dataset?.f) e.target.blur();
    });
    this.shadowRoot.addEventListener("pointerover", (e) => this._tipFor(e));
    this.shadowRoot.addEventListener("pointerdown", (e) => this._tipFor(e));
    this.shadowRoot.addEventListener("pointerout", (e) => {
      const t = e.target.closest?.("[data-tip]");
      if (t && !t.contains(e.relatedTarget)) this._hideTip();
    });
  }

  connectedCallback() {
    this._ro.observe(this);
    this._onStore = () => this._update();
    WT.listeners.add(this._onStore);
  }
  disconnectedCallback() {
    this._ro.disconnect();
    WT.listeners.delete(this._onStore);
  }
  setConfig(c) { this._config = c || {}; }
  getCardSize() { return 16; }
  getGridOptions() { return { columns: "full" }; }

  set hass(hass) {
    this._hass = hass;
    this.toggleAttribute("data-dark", wtIsDark(this, hass));
    WT.ensure(hass);
    this._update();
  }

  _update() {
    const hass = this._hass;
    if (!hass) return;
    const st = wtGet(hass, "stats");
    const dd = wtGet(hass, "day");
    const ex = wtGet(hass, "export");
    const ac = wtGet(hass, "activity");
    const key = (st?.last_updated || "-") + (ex?.last_updated || "-") + (ac?.last_updated || "-") + (this.hasAttribute("data-dark") ? "d" : "l") + WT_LANG.get();
    const dkey = dd?.last_updated || "-";
    // Someone is typing in a field: redraw when they leave it, not under their fingers.
    const typing = this.shadowRoot.activeElement?.matches?.("input, select, textarea");
    if (key !== this._key && typing) {
      if (!this._waitBlur) {
        this._waitBlur = true;
        this.shadowRoot.addEventListener("focusout", () => {
          this._waitBlur = false;
          setTimeout(() => this._update(), 0);
        }, { once: true });
      }
      return;
    }
    if (key !== this._key) {
      this._key = key;
      this._dkey = dkey;
      this._render();
    } else if (dkey !== this._dkey) {
      this._dkey = dkey;
      this._renderCal();
    }
  }

  // ------------------------------------------------------------ tooltip
  _tipFor(e) {
    const t = e.target.closest?.("[data-tip]");
    if (!t) { if (e.type === "pointerdown") this._hideTip(); return; }
    this._showTip(t.dataset.tip, t.getBoundingClientRect());
  }

  _showTip(text, rect) {
    const tip = this.shadowRoot.getElementById("tip");
    const host = this.shadowRoot.querySelector(".ov")?.getBoundingClientRect();
    if (!tip || !host) return;
    tip.innerHTML = text;
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = rect.left + rect.width / 2 - host.left - tw / 2;
    x = Math.max(8, Math.min(x, host.width - tw - 8));
    let y = rect.top - host.top - th - 8;
    if (y < 4) y = rect.bottom - host.top + 8;
    tip.style.transform = `translate(${x}px, ${y}px)`;
  }

  _hideTip() {
    const tip = this.shadowRoot.getElementById("tip");
    if (tip) tip.hidden = true;
  }

  // ------------------------------------------------------------- render
  _render() {
    if (!this._hass) return;
    const st = wtGet(this._hass, "stats");
    if (!st) {
      wtBody(this, CSS + OV_CSS).innerHTML = `<div class="wc empty">
        <p class="big">${L("No stats yet")}</p><p>Update <code>workout.py</code> and reload it, then log a set.</p></div>`;
      return;
    }
    this._dark = this.hasAttribute("data-dark");
    const a = st.attributes;
    // every section is its own card: 18px padding each side, 16px between cards
    const W = Math.max(260, (this._w || 400) - 38);
    const wide = W > 720;
    const colW = wide ? (W - 54) / 2 : W;

    this._wtScrollsItself = !!(this._scrollToDay && this._dayData());
    wtBody(this, CSS + OV_CSS).innerHTML = `
      <div class="wc ov ${wide ? "wide" : ""}">
        ${this._week(a)}
        <div class="grid">
          ${this._activity(W)}
          ${this._progress(a, W)}
          ${this._weekly(a, colW)}
          ${this._calendar(a, colW)}
          ${this._gymTime(a, colW)}
          ${this._cardioPanel(colW)}
          ${this._balance(a)}
          ${this._body(a, colW)}
          ${this._bests(a)}
          ${this._calendarMonth(a)}
          ${this._export()}
        </div>
        <div id="tip" class="tip" role="tooltip" hidden></div>
      </div>`;
    this._wireLine();
    if (this._scrollToDay && this._dayData()) {
      this._scrollToDay = false;
      this.shadowRoot.getElementById("dayd")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  // Calendar + day editing --------------------------------------------
  _renderCal() {
    const old = this.shadowRoot.querySelector(".calm");
    const st = wtGet(this._hass, "stats");
    if (!old || !st) { this._render(); return; }
    // keep whatever field has focus (e.g. the reps box you just tabbed into)
    const act = this.shadowRoot.activeElement;
    const focusSel = act?.dataset?.f && act.closest("tr") ? `tr[data-id="${act.closest("tr").dataset.id}"] [data-f="${act.dataset.f}"]` : null;
    const tpl = document.createElement("template");
    tpl.innerHTML = this._calendarMonth(st.attributes);
    old.replaceWith(tpl.content.firstElementChild);
    if (focusSel) this.shadowRoot.querySelector(focusSel)?.focus({ preventScroll: true });
    if (this._scrollToDay && this._dayData()) {
      this._scrollToDay = false;
      this.shadowRoot.getElementById("dayd")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  _openDay(day) {
    this._day = day;
    this._dayErr = "";
    this._scrollToDay = true;
    this._renderCal();
    wtCall(this._hass, "workout_open_day", { day }).catch((err) => {
      this._dayErr = L("Couldn't open this day: {e}", { e: err.message || err });
      this._renderCal();
    });
  }

  _closeDay() {
    this._day = null;
    this._renderCal();
    wtCall(this._hass, "workout_open_day", { day: "" }).catch(() => {});
  }

  _dayData() {
    const d = wtGet(this._hass, "day");
    return d && d.state === this._day ? d.attributes : null;
  }

  _flashDay(msg) {
    this._dayMsg = msg;
    clearTimeout(this._dayT);
    this._dayT = setTimeout(() => { this._dayMsg = ""; this._renderCal(); }, 1600);
  }

  async _mutate(service, data, msg) {
    try {
      this._dayErr = "";
      await wtCall(this._hass, service, data);
      this._flashDay(msg);
      this._renderCal();
    } catch (err) {
      this._dayErr = L("Couldn't save: {e}", { e: err.message || err });
      this._renderCal();
    }
  }

  _saveRow(tr) {
    if (!tr) return;
    const val = (f) => tr.querySelector(`[data-f="${f}"]`).value.replace(",", ".");
    const weight = Number(val("weight")), reps = Math.round(Number(val("reps"))), rpe = Number(val("rpe") || 0);
    if (isNaN(weight) || weight < 0 || !reps || reps < 1) { this._dayErr = L("Weight must be 0 or more and reps at least 1."); this._renderCal(); return; }
    this._dayErr = "";
    this._mutate("workout_update_set", { set_id: Number(tr.dataset.id), weight, reps, rpe }, L("Saved"));
  }

  _addSet(exercise) {
    this._mutate("workout_add_set", { day: this._day, exercise }, L("Added a set of {ex}", { ex: exercise }));
  }

  _onAct(e) {
    const b = e.target.closest("[data-act]");
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === "prev" || act === "next") {
      const [y, m] = this._monthKey().split("-").map(Number);
      const d = new Date(y, m - 1 + (act === "next" ? 1 : -1), 1);
      this._month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      this._renderCal();
    } else if (act === "day") {
      if (this._day === b.dataset.d) this._closeDay(); else this._openDay(b.dataset.d);
    } else if (act === "close") {
      this._closeDay();
    } else if (act === "del") {
      if (b.dataset.armed) this._mutate("workout_delete_set", { set_id: Number(b.dataset.id) }, L("Set removed"));
      else {
        b.dataset.armed = "1"; b.textContent = L("Remove?"); b.classList.add("armed");
        setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = "\u2715"; b.classList.remove("armed"); } }, 3000);
      }
    } else if (act === "cdel") {
      if (b.dataset.armed) this._mutate("workout_delete_cardio", { entry_id: Number(b.dataset.id) }, L("Removed"));
      else {
        b.dataset.armed = "1"; b.textContent = L("Remove?"); b.classList.add("armed");
        setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = "\u2715"; b.classList.remove("armed"); } }, 3000);
      }
    } else if (act === "addset") {
      this._addSet(b.dataset.ex);
    } else if (act === "pick-ex") {
      this._ex = b.dataset.name;
      this._render();
    } else if (act === "wu") {
      this._mutate("workout_update_set", { set_id: Number(b.dataset.id), warmup: b.dataset.on !== "1" },
        b.dataset.on === "1" ? L("Marked as working set") : L("Marked as warm-up"));
    } else if (act === "body-add") {
      const metric = this.shadowRoot.getElementById("b-metric").value;
      const raw = this.shadowRoot.getElementById("b-value").value.replace(",", ".");
      const value = Number(raw);
      if (!raw || isNaN(value) || value <= 0) { this._bodyMsg = L("Enter a number first."); this._render(); return; }
      this._bodyMetric = metric === "height" ? null : metric;
      if (metric === "height") this._heightEdit = false;
      wtCall(this._hass, "workout_log_body", { metric, value })
        .then(() => { this._bodyMsg = L("Saved"); this._render(); setTimeout(() => { this._bodyMsg = ""; this._render(); }, 2000); })
        .catch((err) => { this._bodyMsg = L("Couldn't save: {e}", { e: err.message || err }); this._render(); });
    } else if (act === "height-edit") {
      this._heightEdit = true;
      this._bodyMetric = "height";
      this._render();
      this.shadowRoot.getElementById("b-value")?.focus();
    } else if (act === "body-del") {
      if (b.dataset.armed) wtCall(this._hass, "workout_delete_body", { entry_id: Number(b.dataset.id) });
      else {
        b.dataset.armed = "1"; b.textContent = L("Remove?"); b.classList.add("armed");
        setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = "\u2715"; b.classList.remove("armed"); } }, 3000);
      }
    } else if (act === "act-save") {
      const root = this.shadowRoot;
      const val = (id) => root.getElementById(id)?.value ?? "";
      const goal = Number(val("act-goal"));
      if (!goal || goal < 500) { this._actMsg = L("Step goal must be at least 500."); this._render(); return; }
      const data = { goal, nudge: root.getElementById("act-nudge-on")?.checked ? (val("act-nudge") || "17:00") : "" };
      wtCall(this._hass, "workout_activity_settings", data)
        .then(() => { this._actMsg = L("Saved"); this._render(); setTimeout(() => { this._actMsg = ""; this._render(); }, 2000); })
        .catch((err) => { this._actMsg = L("Couldn't save: {e}", { e: err.message || err }); this._render(); });
    } else if (act === "act-body") {
      this._bodyMetric = b.dataset.metric;
      this._render();
      const f = this.shadowRoot.getElementById("b-value");
      if (f) { f.scrollIntoView({ block: "center", behavior: "smooth" }); f.focus({ preventScroll: true }); }
    } else if (act === "export") {
      this._exporting = true;
      this._render();
      wtCall(this._hass, "workout_export").finally(() => { this._exporting = false; this._render(); });
    }
  }

  _monthKey() {
    if (!this._month) this._month = localISO(0).slice(0, 7);
    return this._month;
  }

  _calendarMonth(a) {
    const key = this._monthKey();
    const [y, m] = key.split("-").map(Number);
    const days = new Map((a.days || []).map((d) => [d[0], d]));
    const first = new Date(y, m - 1, 1);
    const nDays = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7;
    const today = a.today || localISO(0);
    const earliest = (a.days && a.days[0] && a.days[0][0].slice(0, 7)) || key;
    let workouts = 0, sets = 0;
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(`<span class="mday blank" aria-hidden="true"></span>`);
    for (let d = 1; d <= nDays; d++) {
      const iso = `${key}-${String(d).padStart(2, "0")}`;
      const info = days.get(iso);
      const future = iso > today;
      if (info) { workouts++; sets += info[1]; }
      const cmin = info ? info[3] || 0 : 0;
      const label = `${fmtDayLong(iso)}${info ? `, ${[info[1] ? L("{n} sets: {g}", { n: info[1], g: info[2].map(gname).join(", ") }) : "", cmin ? L("{m} min cardio", { m: cmin }) : ""].filter(Boolean).join(", ")}` : future ? "" : `, ${L("rest day")}`}`;
      cells.push(`<button class="mday ${info ? "on" : ""} ${cmin ? "c" : ""} ${cmin && !info[1] ? "conly" : ""} ${iso === today ? "today" : ""} ${iso === this._day ? "sel" : ""}"
        data-act="day" data-d="${iso}" ${future ? "disabled" : ""} aria-label="${esc(label)}" aria-pressed="${iso === this._day}">
        <span class="dn">${d}</span>
        <span class="pl">${info && info[1] ? info[1] : ""}</span>
      </button>`);
    }
    const monthName = first.toLocaleDateString(locale(), { month: "long", year: "numeric" });
    return `<section class="panel span calm">
      <div class="phead">
        <h2>${L("Calendar")}</h2>
        <div class="mnav">
          <button data-act="prev" aria-label="${L("Previous month")}" ${key <= earliest ? "disabled" : ""}>\u2039</button>
          <span>${esc(monthName)}</span>
          <button data-act="next" aria-label="${L("Next month")}" ${key >= today.slice(0, 7) ? "disabled" : ""}>\u203a</button>
        </div>
      </div>
      <p class="sub">${workouts ? L(workouts === 1 ? "1 workout and {s} sets this month. Tap a day to see or change it." : "{n} workouts and {s} sets this month. Tap a day to see or change it.", { n: workouts, s: sets }) : L("No workouts logged this month. Tap a day to add one.")}</p>
      <div class="calbody ${this._day ? "open" : ""}">
        <div class="mgrid">${DOW.map((d) => `<span class="mh">${nl() ? DOW_NL[DOW.indexOf(d)] : d.slice(0, 2)}</span>`).join("")}${cells.join("")}</div>
        ${this._day ? this._dayPanel() : ""}
      </div>
    </section>`;
  }

  _dayPanel() {
    const d = this._dayData();
    const head = `<div class="dhead"><h3>${esc(fmtDayLong(this._day))}</h3>
      <span class="dmsg" role="status">${esc(this._dayMsg || "")}</span>
      <button class="link quiet" data-act="close">${L("Close")}</button></div>`;
    if (this._dayErr && !d) return `<div class="dayd" id="dayd">${head}<p class="err">${esc(this._dayErr)}</p></div>`;
    if (!d) return `<div class="dayd" id="dayd">${head}<p class="hint">${L("Loading\u2026")}</p></div>`;
    const rpeOpts = (v) => `<option value="0" ${!v ? "selected" : ""}>\u2013</option>` +
      [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10].map((r) => `<option value="${r}" ${Number(v) === r ? "selected" : ""}>${r}</option>`).join("");
    const blocks = d.exercises.map((ex) => `<div class="dex">
      <h4>${esc(ex.name)} <small>${esc(gname(ex.group))}</small></h4>
      <table class="dsets"><thead><tr><th scope="col">${L("Set")}</th><th scope="col">${L("Weight")}</th><th scope="col">${L("Reps")}</th><th scope="col">RPE</th><th scope="col"><span class="sr">${L("Type")}</span></th><th></th></tr></thead><tbody>
      ${ex.sets.map((s, i) => `<tr data-id="${s.id}">
        <td class="sn">${i + 1}</td>
        <td><label class="unit"><input data-f="weight" inputmode="decimal" value="${num(s.weight)}" aria-label="${L("Set {n} weight in kg", { n: i + 1 })}"><span>kg</span></label></td>
        <td><input data-f="reps" inputmode="numeric" value="${s.reps}" aria-label="${L("Set {n} reps", { n: i + 1 })}"></td>
        <td><select data-f="rpe" aria-label="${L("Set {n} RPE", { n: i + 1 })}">${rpeOpts(s.rpe)}</select></td>
        <td><button class="wtog ${s.kind === "warmup" ? "on" : ""}" data-act="wu" data-id="${s.id}" data-on="${s.kind === "warmup" ? 1 : 0}"
          aria-pressed="${s.kind === "warmup"}" title="${L("Warm-up set")}">W</button></td>
        <td><button class="del" data-act="del" data-id="${s.id}" aria-label="${L("Remove set {n}", { n: i + 1 })}">\u2715</button></td>
      </tr>`).join("")}
      </tbody></table>
      <button class="link" data-act="addset" data-ex="${esc(ex.name)}">+ Add a set</button>
    </div>`).join("");
    const catalog = (d.catalog || []).map((c) => `<optgroup label="${esc(gname(c.group))}">${c.exercises.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("")}</optgroup>`).join("");
    const visit = (d.visit || []).map((v) => v.end ? L("at the gym {a}\u2013{b} ({m} min)", { a: v.start, b: v.end, m: v.minutes }) : L("at the gym since {t}", { t: v.start })).join(", ");
    const sub = d.sets || d.warmups
      ? `${d.groups.map(gname).join(" + ")}: ${L(d.sets === 1 ? "1 working set" : "{n} working sets", { n: d.sets })}${d.warmups ? ` + ${L(d.warmups === 1 ? "1 warm-up" : "{n} warm-ups", { n: d.warmups })}` : ""}${visit ? `, ${visit}` : ""}. ${L("Changes save when you leave a field; W marks a warm-up.")}`
      : (d.cardio || []).length ? L("Cardio only. Add exercises below if you also lifted.")
      : L("Nothing logged on this day. Add the exercises you did below.");
    const cardio = (d.cardio || []).length ? `<div class="dex"><h4>${L("Cardio")}</h4><ul class="ctoday">${d.cardio.map((c) => `<li>
        <span><b>${esc(aname(c.activity))}</b> ${esc(cardioLine(c))}</span>
        <button class="del" data-act="cdel" data-id="${c.id}" aria-label="${L("Delete")}">\u2715</button></li>`).join("")}</ul></div>` : "";
    return `<div class="dayd" id="dayd">
      ${head}
      <p class="sub">${esc(sub)}</p>
      ${this._dayErr ? `<p class="err">${esc(this._dayErr)}</p>` : ""}
      ${blocks}
      ${cardio}
      <label class="addex"><span>${L("Add an exercise")}</span>
        <select id="add-ex"><option value="">${L("Choose\u2026")}</option>${catalog}</select></label>
    </div>`;
  }

  // Steps and calories ---------------------------------------------------
  _activity(W) {
    const part = wtGet(this._hass, "activity");
    const a = part?.attributes;
    if (!a || !a.settings) return "";
    const n = (x) => (x == null ? "\u2013" : Number(x).toLocaleString(locale()));
    const s = a.settings;
    const k = a.kcal || {};
    const pct = Math.min(100, a.percent || 0);
    const noSteps = !(a.sources?.steps || []).length;
    const noWeight = (a.missing || []).includes("weight");

    // ---- today
    const left = Math.max(0, a.goal - a.steps);
    const stepsTile = `<div class="atile">
        <span class="alab">${L("Steps today")}</span>
        <p class="abig"><b>${n(a.steps)}</b><span>${L("of {g}", { g: n(a.goal) })}</span></p>
        <div class="track agoal" role="progressbar" aria-valuemin="0" aria-valuemax="${a.goal}" aria-valuenow="${a.steps}"
          aria-label="${L("Steps toward today's goal")}"><i style="width:${pct}%" class="${a.steps >= a.goal ? "met" : ""}"></i></div>
        <small>${a.steps >= a.goal ? L("Goal reached") : L("{n} to go", { n: n(left) })}</small>
      </div>`;
    const gymWhy = a.gym_basis === "visit" ? L("{m} min at the gym", { m: a.gym_minutes }) : a.gym_basis === "sets" ? L("{m} min, from the sets you logged", { m: a.gym_minutes }) : L("no gym today");
    const parts = [
      [L("Walking"), k.walking, L("{n} steps", { n: n(a.steps) })],
      [L("Gym"), k.gym, gymWhy],
    ];
    const kcalTile = `<div class="atile">
        <span class="alab">${L("Active calories today")}</span>
        <p class="abig"><b>${k.total == null ? "\u2013" : `\u2248 ${n(k.total)}`}</b><span>kcal</span></p>
        <ul class="akcal">${parts.map(([l, v, tip]) => `<li data-tip="${esc(`<b>${l}</b><br>${tip}`)}"><span>${l}</span><b>${n(v)}</b></li>`).join("")}</ul>
        ${a.watch_kcal != null ? `<small>${L("Watch measured {k} kcal active today", { k: n(a.watch_kcal) })}</small>` : `<small>${L("What you burned by moving, estimated from your weight, steps and gym time. Your resting burn isn't included.")}</small>`}
      </div>`;

    // ---- two weeks of steps
    const days = a.history?.days || [];
    let chart = "";
    if (days.some((d) => d.steps)) {
      const H = 130, padL = 38, padB = 22, padT = 12;
      const goalMax = Math.max(...days.map((d) => d.goal || a.goal), a.goal);
      const maxV = Math.max(goalMax, ...days.map((d) => d.steps || 0));
      const ticks = niceTicks(0, maxV, 3);
      const top = ticks[ticks.length - 1];
      const bw = (W - padL) / days.length;
      const barW = Math.max(6, Math.min(26, bw - 6));
      const y = (v) => padT + (H - padT - padB) * (1 - v / top);
      const bars = days.map((d, i) => {
        const cx = padL + bw * i + bw / 2;
        const v = d.steps || 0;
        const h = Math.max(0, y(0) - y(v));
        const r = Math.min(4, barW / 2, h);
        const met = d.goal && v >= d.goal;
        const isToday = i === days.length - 1;
        const tip = `<b>${isToday ? L("Today") : fmtDayLong(d.day)}</b><br>${d.steps == null ? L("No data") : L("{n} steps", { n: n(v) })}${d.kcal != null ? `<br>\u2248 ${n(d.kcal)} kcal${isToday ? ` ${L("so far")}` : ""}` : ""}${d.watch_kcal != null ? `<br><span class="mute">${L("watch: {k} kcal active", { k: n(d.watch_kcal) })}</span>` : ""}`;
        const bar = v ? `<path d="M${cx - barW / 2},${y(0)} V${y(v) + r} q0,-${r} ${r},-${r} H${cx + barW / 2 - r} q${r},0 ${r},${r} V${y(0)} Z" class="sbar ${met ? "met" : ""} ${isToday ? "now" : ""}"/>` : "";
        return `<g data-tip="${esc(tip)}"><rect x="${cx - bw / 2}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>${bar}</g>`;
      }).join("");
      const grid = ticks.map((t) => `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${padL - 6}" y="${y(t) + 4}" class="ax" text-anchor="end">${t >= 1000 ? `${num(t / 1000)}k` : t}</text>`).join("");
      const goalLine = `<line x1="${padL}" x2="${W}" y1="${y(a.goal)}" y2="${y(a.goal)}" class="goalline"/><text x="${W}" y="${y(a.goal) - 5}" class="ax" text-anchor="end">${L("goal")}</text>`;
      const xl = `<text x="${padL + bw / 2}" y="${H - 5}" class="ax" text-anchor="start">${fmtDay(days[0].day)}</text><text x="${W}" y="${H - 5}" class="ax" text-anchor="end">${L("Today")}</text>`;
      chart = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L("Steps per day, last two weeks")}">${grid}${goalLine}${bars}${xl}</svg>`;
    }
    const h = a.history || {};
    const summary = h.days_counted_7d
      ? L("Last 7 days: {s} steps a day on average, goal reached on {g} of {d} days", { s: n(h.avg_steps_7d), g: h.goal_days_7d, d: h.days_counted_7d }) + (h.avg_kcal_7d != null ? `, ${L("\u2248 {k} kcal a day", { k: n(h.avg_kcal_7d) })}` : "") + "."
      : L("Your daily history builds up from today.");

    // ---- what's missing
    const hints = [];
    if (noSteps) hints.push(L("No step counter found. Install the Home Assistant app on your phone, link your phone to your person (Settings \u2192 People), and turn on its Steps sensor."));
    if (noWeight) hints.push(`${L("Add your body weight in Body below for the calorie estimate.")} <button class="link quiet" data-act="act-body" data-metric="weight">${L("Add weight")}</button>`);

    // ---- settings
    const settingsOpen = this._actMsg ? "open" : "";
    const settings = `<details class="numbers aset" ${settingsOpen}><summary>${L("Settings")}</summary>
        <div class="bform agrid">
          <label>${L("Step goal")}<input id="act-goal" inputmode="numeric" value="${s.goal}"></label>
          <label class="anudge">${L("Reminder at")}<span class="unit"><input type="checkbox" id="act-nudge-on" ${s.nudge ? "checked" : ""} aria-label="${L("Step reminder on")}">
            <input id="act-nudge" type="time" value="${s.nudge || "17:00"}" aria-label="${L("Reminder time")}"></span></label>
          <button class="add-btn" data-act="act-save">${L("Save")}</button>
        </div>
        <p class="sub">${a.phone ? L("The reminder goes to your phone when you're below your goal at that time.") : L("No phone found for reminders: set Notifications in the integration's settings.")}
          ${L("Steps from {s}.", { s: (a.sources?.steps || []).map((e) => `<code>${esc(e)}</code>`).join(", ") || L("nothing yet") })}</p>
        ${this._actMsg ? `<p class="hint">${esc(this._actMsg)}</p>` : ""}
      </details>`;

    return `<section class="panel span act">
      <h2>${L("Activity")}</h2>
      <div class="atiles">${stepsTile}${kcalTile}</div>
      ${hints.map((t) => `<p class="warn">${t}</p>`).join("")}
      ${chart}
      <p class="sub">${esc(summary)}</p>
      ${settings}
    </section>`;
  }

  // Time in the gym ----------------------------------------------------
  _gymTime(a, W) {
    const g = a.gym;
    if (!g) return "";
    const weeks = g.weeks || [];
    const fmt = (m) => (m >= 60 ? `${Math.floor(m / 60)} ${nl() ? "u" : "h"}${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
    const any = weeks.some((w) => w.minutes);
    if (!any) {
      return `<section class="panel"><h2>${L("Time in the gym")}</h2>
        <p class="hint">${L("Nothing yet. It fills in from gym arrivals and departures, or from when you log your first and last set.")}</p></section>`;
    }
    const H = 150, padL = 30, padB = 22, padT = 18;
    const maxH = Math.max(1, ...weeks.map((w) => w.minutes / 60));
    const ticks = niceTicks(0, maxH, 3);
    const top = ticks[ticks.length - 1];
    const bw = (W - padL) / weeks.length;
    const barW = Math.max(6, Math.min(28, bw - 4));
    const y = (v) => padT + (H - padT - padB) * (1 - v / top);
    const col = SERIES[this._dark ? "dark" : "light"].weight;
    const bars = weeks.map((w, i) => {
      const cx = padL + bw * i + bw / 2;
      const hrs = w.minutes / 60;
      const h = Math.max(0, y(0) - y(hrs));
      const r = Math.min(4, barW / 2, h);
      const est = w.estimated_minutes ? `<br><span class="mute">${L("{t} estimated from logged sets", { t: fmt(w.estimated_minutes) })}</span>` : "";
      const tip = `<b>${L("Week of {d}", { d: fmtDay(w.start) })}</b><br>${w.minutes ? L(w.visits === 1 ? "{t} over 1 visit" : "{t} over {n} visits", { t: fmt(w.minutes), n: w.visits }) : L("No gym time")}${est}`;
      const bar = w.minutes ? `<path d="M${cx - barW / 2},${y(0)} V${y(hrs) + r} q0,-${r} ${r},-${r} H${cx + barW / 2 - r} q${r},0 ${r},${r} V${y(0)} Z" fill="${col}" class="${i === weeks.length - 1 ? "" : "past"}"/>` : "";
      return `<g data-tip="${esc(tip)}"><rect x="${cx - bw / 2}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>${bar}</g>`;
    }).join("");
    const grid = ticks.map((t) => `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${padL - 6}" y="${y(t) + 4}" class="ax" text-anchor="end">${t}h</text>`).join("");
    const xl = `<text x="${padL + bw / 2}" y="${H - 5}" class="ax" text-anchor="start">${fmtDay(weeks[0].start)}</text><text x="${W}" y="${H - 5}" class="ax" text-anchor="end">${L("This week")}</text>`;
    const avg = g.avg_week_minutes;
    return `<section class="panel">
      <h2>${L("Time in the gym")}</h2>
      <p class="stat"><b>${avg != null ? fmt(avg) : fmt(g.this_week_minutes)}</b><span>${avg != null ? L(g.avg_weeks_counted === 1 ? "a week on average (last full week)" : "a week on average (last {n} full weeks)", { n: g.avg_weeks_counted }) : L("so far this week")}</span></p>
      <p class="sub">${g.avg_session_minutes ? `${L("About {t} per visit.", { t: fmt(g.avg_session_minutes) })} ` : ""}${L("This week: {t}.", { t: fmt(g.this_week_minutes) })}</p>
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L("Hours in the gym per week")}">${grid}${bars}${xl}</svg>
    </section>`;
  }

  // Cardio ----------------------------------------------------------------
  _cardioPanel(W) {
    const c = wtGet(this._hass, "cardio")?.attributes;
    if (!c || !c.weeks) return "";
    const weeks = c.weeks;
    if (!weeks.some((w) => w.minutes)) {
      return `<section class="panel"><h2>${L("Cardio")}</h2>
        <p class="hint">${L("Nothing yet. Turn on Cardio on the Workout tab to log treadmill, bike, rower and more.")}</p></section>`;
    }
    const H = 150, padL = 34, padB = 22, padT = 18;
    const target = c.target || 150;
    const ticks = niceTicks(0, Math.max(target, ...weeks.map((w) => w.minutes)), 3);
    const top = ticks[ticks.length - 1];
    const bw = (W - padL) / weeks.length;
    const barW = Math.max(6, Math.min(28, bw - 4));
    const y = (v) => padT + (H - padT - padB) * (1 - v / top);
    const bars = weeks.map((w, i) => {
      const cx = padL + bw * i + bw / 2;
      const h = Math.max(0, y(0) - y(w.minutes));
      const r = Math.min(4, barW / 2, h);
      const tip = `<b>${L("Week of {d}", { d: fmtDay(w.start) })}</b><br>${w.minutes ? `${w.minutes} min${w.km ? ` \u00b7 ${num(w.km)} km` : ""} \u00b7 ${L("{n} sessions", { n: w.sessions })}` : L("No cardio")}`;
      const bar = w.minutes ? `<path d="M${cx - barW / 2},${y(0)} V${y(w.minutes) + r} q0,-${r} ${r},-${r} H${cx + barW / 2 - r} q${r},0 ${r},${r} V${y(0)} Z" class="cbar ${w.minutes >= target ? "hit" : ""} ${i === weeks.length - 1 ? "" : "past"}"/>` : "";
      return `<g data-tip="${esc(tip)}"><rect x="${cx - bw / 2}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>${bar}</g>`;
    }).join("");
    const grid = ticks.map((t) => `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${padL - 6}" y="${y(t) + 4}" class="ax" text-anchor="end">${t}</text>`).join("");
    const goal = `<line x1="${padL}" x2="${W}" y1="${y(target)}" y2="${y(target)}" class="goal-l"/><text x="${W}" y="${y(target) - 5}" class="ax goal-t" text-anchor="end">${L("{t} min goal", { t: target })}</text>`;
    const xl = `<text x="${padL + bw / 2}" y="${H - 5}" class="ax" text-anchor="start">${fmtDay(weeks[0].start)}</text><text x="${W}" y="${H - 5}" class="ax" text-anchor="end">${L("This week")}</text>`;
    const done = weeks.slice(0, -1).filter((w) => w.minutes);
    const avg = done.length ? Math.round(done.reduce((t, w) => t + w.minutes, 0) / (weeks.length - 1)) : null;
    // per activity: last session and how the pace moved over the last ones
    const acts = Object.entries(c.trend || {}).sort((x, y2) => (y2[1].at(-1).day > x[1].at(-1).day ? 1 : -1)).slice(0, 4).map(([k, pts]) => {
      const last = pts.at(-1);
      const withPace = ["treadmill", "run", "walk"].includes(k) ? pts.filter((p) => p.pace) : [];
      let move = "";
      if (withPace.length >= 4) {
        const half = Math.floor(withPace.length / 2);
        const avgP = (xs) => xs.reduce((t, p) => t + p.pace, 0) / xs.length;
        const diff = Math.round((avgP(withPace.slice(0, half)) - avgP(withPace.slice(half))) * 60);
        if (Math.abs(diff) >= 3) move = diff > 0 ? `<em class="pos">${L("{s} s/km faster", { s: diff })}</em>` : `<em class="neg">${L("{s} s/km slower", { s: -diff })}</em>`;
      }
      return `<li><span><b>${esc(aname(k))}</b><small>${esc(L("{n} times", { n: pts.length }))} \u00b7 ${esc(L("last {d}", { d: fmtDay(last.day) }))}</small></span>
        <span class="cl">${esc(cardioLine({ ...last, activity: k }))}${move}</span></li>`;
    }).join("");
    return `<section class="panel">
      <h2>${L("Cardio")}</h2>
      <p class="stat"><b>${c.week_minutes} min</b><span>${L("this week, goal {t}", { t: target })}</span></p>
      <p class="sub">${avg != null ? L("About {m} min a week on average.", { m: avg }) : ""}</p>
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L("Minutes of cardio per week")}">${grid}${goal}${bars}${xl}</svg>
      ${acts ? `<ul class="cacts">${acts}</ul>` : ""}
    </section>`;
  }

  // Body weight and measurements ----------------------------------------
  _body(a, W) {
    const b = a.body;
    if (!b) return "";
    // The server's core predates height/BMI: say so instead of failing silently.
    const outdated = Array.isArray(b.metrics) && !b.metrics.some((m) => m.key === "height");
    this._bodyOutdated = outdated;
    // Every measurement is always offered, even if the server data predates it.
    const KNOWN = [["weight", "Body weight", "kg"], ["bodyfat", "Body fat", "%"], ["waist", "Waist", "cm"],
      ["chest", "Chest", "cm"], ["arms", "Arms", "cm"], ["thighs", "Thighs", "cm"], ["hips", "Hips", "cm"],
      ["height", "Height", "cm"]];
    const metrics = (b.metrics || []).slice();
    KNOWN.forEach(([key, label, unit]) => {
      if (!metrics.some((m) => m.key === key)) metrics.push({ key, label, unit, latest: null });
    });
    const weight = metrics.find((m) => m.key === "weight");
    let chart = "";
    if (weight && weight.series && weight.series.length >= 2) {
      const pts = weight.series;
      const H = 120, padL = 34, padR = 44, padT = 10, padB = 20;
      const vals = pts.map((p) => p[1]);
      let lo = Math.min(...vals), hi = Math.max(...vals);
      const span = Math.max(hi - lo, 1);
      lo -= span * 0.2; hi += span * 0.2;
      const t0 = pd(pts[0][0]).getTime(), t1 = pd(pts[pts.length - 1][0]).getTime();
      const x = (d) => padL + ((pd(d).getTime() - t0) / Math.max(t1 - t0, 1)) * (W - padL - padR);
      const yv = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
      const col = SERIES[this._dark ? "dark" : "light"].weight;
      const path = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${yv(p[1]).toFixed(1)}`).join("");
      const ticks = niceTicks(lo, hi, 3).filter((t) => t >= lo && t <= hi);
      const last = pts[pts.length - 1];
      chart = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L("Body weight over time")}">
        ${ticks.map((t) => `<line x1="${padL}" x2="${W - padR}" y1="${yv(t)}" y2="${yv(t)}" class="gl"/><text x="${padL - 6}" y="${yv(t) + 4}" class="ax" text-anchor="end">${num(t)}</text>`).join("")}
        <path d="${path}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>
        ${pts.map((p) => `<circle cx="${x(p[0])}" cy="${yv(p[1])}" r="3" fill="${col}" class="pt" data-tip="${esc(`<b>${fmtDayLong(p[0])}</b><br>${num(p[1])} kg`)}"/>`).join("")}
        <text x="${x(last[0]) + 8}" y="${yv(last[1]) + 4}" class="endl">${num(last[1])} kg</text>
        <text x="${padL}" y="${H - 4}" class="ax">${fmtDay(pts[0][0])}</text>
        <text x="${W - padR}" y="${H - 4}" class="ax" text-anchor="end">${fmtDay(last[0])}</text>
      </svg>`;
    }
    const hasHeight = metrics.some((m) => m.key === "height" && m.latest != null);
    const heightM = metrics.find((m) => m.key === "height");
    const heightCm = heightM && heightM.latest != null ? heightM.latest : null;
    // BMI over time: every weigh-in divided by height squared
    const bmiSpark = () => {
      const wser = (weight && weight.series) || [];
      if (!heightCm || wser.length < 2) return "";
      const h2 = (heightCm / 100) ** 2;
      const vals = wser.map((p) => p[1] / h2);
      const lo = Math.min(...vals), hi = Math.max(...vals), SW = 72, SH = 26, pad = 3;
      const xs = (i) => pad + (i * (SW - 2 * pad)) / (vals.length - 1);
      const ys = (v) => (hi === lo ? SH / 2 : SH - pad - ((v - lo) * (SH - 2 * pad)) / (hi - lo));
      const pts = vals.map((v, i) => `${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).join(" ");
      const label = `BMI from ${num(Math.round(vals[0] * 10) / 10)} on ${fmtDay(wser[0][0])} to ${num(Math.round(vals[vals.length - 1] * 10) / 10)}`;
      return `<svg class="spark" width="${SW}" height="${SH}" viewBox="0 0 ${SW} ${SH}" role="img" aria-label="${esc(label)}"
          data-tip="${esc(`<b>${L("BMI over time")}</b><br>${label}`)}">
        <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${xs(vals.length - 1)}" cy="${ys(vals[vals.length - 1])}" r="2.6" class="last"/></svg>`;
    };
    const derived = (b.derived || []).map((d) => {
      const ch = d.change ? `, ${L("{c} since {d}", { c: (d.change > 0 ? "+" : "") + num(d.change), d: fmtDay(d.change_since) })}` : "";
      const spark = d.key === "bmi" ? bmiSpark() : "";
      return `<li${spark ? ' class="has-spark"' : ""}><span>${esc(L(d.label))}</span>
        <b>${num(d.value)}${d.unit ? `<i>${esc(d.unit)}</i>` : ""}${spark}</b><small>${esc(L(d.note))}${ch}</small></li>`;
    }).join("");
    const heightLine = heightCm != null
      ? `<p class="hline">${L("Height")} ${num(heightCm)} cm <button class="link quiet" data-act="height-edit">${L("Change")}</button></p>`
      : "";
    const derivedBlock = derived
      ? `<ul class="btiles derived">${derived}</ul>${heightLine}`
      : metrics.some((m) => m.key === "weight" && m.latest != null) && !hasHeight
        ? `<p class="hint">${L("Add your height (Measurement \u2192 Height) to see your BMI.")}</p>`
        : heightLine;
    const tiles = metrics.filter((m) => m.latest != null && m.key !== "height").map((m) => {
      const ch = m.change;
      const chTxt = ch == null || ch === 0 ? "" : `<small>${L("{c} since {d}", { c: (ch > 0 ? "+" : "") + num(ch), d: fmtDay(m.change_since) })}</small>`;
      return `<li><span>${esc(L(m.label))}</span><b>${num(m.latest)}<i>${esc(m.unit)}</i></b>${chTxt}</li>`;
    }).join("");
    // Height is asked for once: hide it from the list when known (unless "Change" was tapped)
    const listed = metrics.filter((m) => m.key !== "height" || heightCm == null || this._heightEdit);
    if (this._bodyMetric && !listed.some((m) => m.key === this._bodyMetric)) this._bodyMetric = null;
    const sel = this._bodyMetric || "weight";
    const opts = listed.map((m) => `<option value="${m.key}" ${m.key === sel ? "selected" : ""}>${esc(m.key === "weight" ? L("Weight") : L(m.label))}</option>`).join("");
    const unit = (metrics.find((m) => m.key === sel) || {}).unit || "";
    const recent = (b.recent || []).slice(0, 6).map((r) => {
      const m = metrics.find((x) => x.key === r.metric) || { label: r.metric, unit: "" };
      return `<li><time>${fmtDay(r.day)}</time><span>${esc(L(m.label))}</span><b>${num(r.value)} ${esc(m.unit)}</b>
        <button class="del" data-act="body-del" data-id="${r.id}" aria-label="${L("Remove {m} on {d}", { m: esc(L(m.label)), d: fmtDay(r.day) })}">\u2715</button></li>`;
    }).join("");
    return `<section class="panel">
      <h2>${L("Body")}</h2>
      ${tiles ? `<ul class="btiles">${tiles}</ul>` : `<p class="hint">${L("Log your body weight and measurements to see how they change alongside your lifts.")}</p>`}
      ${this._bodyOutdated ? `<p class="warn">${L("Your tracker is still running an older")} <code>workout_core.py</code>, so height and BMI can't be saved yet. Replace <code>/config/pyscript_modules/workout_core.py</code> and restart Home Assistant.</p>` : derivedBlock}
      ${chart}
      <div class="bform">
        <label>${L("Measurement")}<select id="b-metric">${opts}</select></label>
        <label>${L("Today's value")}<span class="unit"><input id="b-value" inputmode="decimal" placeholder="0"><span>${esc(unit)}</span></span></label>
        <button class="add-btn" data-act="body-add">${L("Save")}</button>
      </div>
      ${this._bodyMsg ? `<p class="hint">${esc(this._bodyMsg)}</p>` : ""}
      ${recent ? `<details class="numbers"><summary>${L("Recent entries")}</summary><ul class="brecent">${recent}</ul></details>` : ""}
    </section>`;
  }

  // Export -----------------------------------------------------------
  _export() {
    const ex = wtGet(this._hass, "export");
    const files = ex?.attributes?.files || [];
    const when = ex && ex.state && ex.state !== "unknown" ? new Date(ex.state) : null;
    const labels = { sets: L("All sets"), body: L("Body measurements"), "gym-visits": L("Gym visits"), cardio: L("Cardio") };
    return `<section class="panel span exp">
      <div class="phead"><h2>${L("Export")}</h2>
        <button class="add-btn small" data-act="export" ${this._exporting ? "disabled" : ""}>${this._exporting ? L("Exporting\u2026") : files.length ? L("Export again") : L("Export to CSV")}</button></div>
      <p class="sub">${L("CSV files you can open in Excel, Numbers or Google Sheets.")}${when ? ` ${L("Last export {t}.", { t: when.toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) })}` : ""}</p>
      ${files.length ? `<ul class="files">${files.map((f) => `<li><a href="${esc(f.url)}" download target="_blank" rel="noopener">${esc(labels[f.name] || f.name)}</a><small>${L("{n} rows", { n: f.rows })}</small></li>`).join("")}</ul>` : ""}
    </section>`;
  }

  // This week ---------------------------------------------------------
  _week(a) {
    const done = a.workouts_this_week || 0;
    const target = a.target_days || 5;
    const tiles = (a.this_week || []).map((d, i) => {
      const isToday = d.day === a.today;
      const cls = d.sets || d.cardio ? "on" : d.future ? "future" : "";
      const what = [d.sets ? L("{n} sets: {g}", { n: d.sets, g: d.groups.map(gname).join(", ") }) : "", d.cardio ? L("{m} min cardio", { m: d.cardio }) : ""].filter(Boolean).join("<br>");
      const tip = `<b>${fmtDayLong(d.day)}</b><br>${what || (d.future ? L("Coming up") : L("Rest day"))}`;
      return `<li class="${cls} ${isToday ? "today" : ""} ${d.cardio && !d.sets ? "conly" : ""}" data-tip="${esc(tip)}">
        <span class="dow">${dow(i)}</span>
        <span class="dot">${d.sets ? d.sets : d.cardio ? `${d.cardio}'` : ""}</span>
        <span class="gs">${[...d.groups.slice(0, d.cardio ? 2 : 3).map((g) => esc(gname(g))), ...(d.cardio ? [L("Cardio")] : [])].join("<br>")}</span>
      </li>`;
    }).join("");
    const left = Math.max(target - done, 0);
    return `<header class="week">
      <h1><b>${done}</b><span> ${L("of {t} workouts this week", { t: target })}</span></h1>
      <p class="sub">${left ? L("{n} to go", { n: left }) : L("Weekly target reached")} \u00b7 ${L("{n} workouts logged in total", { n: a.total_workouts })}</p>
      <ol class="days">${tiles}</ol>
    </header>`;
  }

  // Weight progression --------------------------------------------------
  _progress(a, W) {
    const exs = (a.exercises || []).filter((e) => e.points.length);
    if (!exs.length) return `<section class="panel span"><h2>${L("Weight progression")}</h2><p class="hint">${L("Log a few sessions and your progression shows up here.")}</p></section>`;
    const order = [...(a.balance || []).map((b) => b.group)];
    exs.forEach((e) => { if (!order.includes(e.group)) order.push(e.group); });
    const groups = order.filter((g) => exs.some((e) => e.group === g));
    if (!this._grp || (this._grp !== "all" && !groups.includes(this._grp))) this._grp = "all";
    const inGroup = this._grp === "all" ? exs : exs.filter((e) => e.group === this._grp);
    if (!this._ex || (this._ex !== "all" && !inGroup.find((e) => e.name === this._ex))) {
      this._ex = this._grp === "all" ? inGroup[0].name : "all";
    }
    const filters = `<div class="filters">
        <label>${L("Muscle group")}<select id="grp-pick">
          <option value="all" ${this._grp === "all" ? "selected" : ""}>${L("All groups")}</option>
          ${groups.map((g) => `<option value="${esc(g)}" ${g === this._grp ? "selected" : ""}>${esc(gname(g))}</option>`).join("")}
        </select></label>
        <label>${L("Exercise")}<select id="ex-pick">
          <option value="all" ${this._ex === "all" ? "selected" : ""}>${L("All exercises (compare)")}</option>
          ${inGroup.map((e) => `<option value="${esc(e.name)}" ${e.name === this._ex ? "selected" : ""}>${esc(e.name)}</option>`).join("")}
        </select></label>
      </div>`;
    const body = this._ex === "all" ? this._progressMulti(inGroup, W) : this._progressOne(inGroup.find((e) => e.name === this._ex), W);
    return `<section class="panel span">
      <h2>${L("Weight progression")}</h2>
      ${filters}
      ${body}
    </section>`;
  }

  _progressOne(ex, W) {
    const pts = ex.points;
    const bw = pts.every((p) => !p.top);
    const col = SERIES[this._dark ? "dark" : "light"];
    const series = bw
      ? [{ label: L("Reps (bodyweight)"), color: col.weight, vals: pts.map((p) => p.reps), unit: ` ${L("reps")}` }]
      : [
          { label: L("Working weight"), color: col.weight, vals: pts.map((p) => p.top), unit: " kg" },
          { label: L("Estimated max"), color: col.max, vals: pts.map((p) => p.strength), unit: " kg" },
        ];
    const H = 220, padL = 40, padR = 52, padT = 12, padB = 26;
    const all = series.flatMap((s) => s.vals);
    let lo = Math.min(...all), hi = Math.max(...all);
    const span = hi - lo || Math.max(hi * 0.2, 5);
    lo = Math.max(0, lo - span * 0.15); hi = hi + span * 0.15;
    const ticks = niceTicks(lo, hi, 4);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const n = pts.length;
    const x = (i) => (n === 1 ? padL + (W - padL - padR) / 2 : padL + (i * (W - padL - padR)) / (n - 1));
    const y = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
    this._line = {
      H, padB,
      hits: pts.map((p, i) => ({
        x: x(i),
        top: y(Math.max(...series.map((s) => s.vals[i]))),
        html: `<b>${fmtDayLong(p.day)}</b><br>` +
          series.map((s) => `<span class="sw" style="background:${s.color}"></span>${s.label}: <b>${num(s.vals[i])}${s.unit}</b>`).join("<br>") +
          (bw ? "" : `<br><span class="mute">${L("Top set {w} kg \u00d7 {r}, {n} sets", { w: num(p.top), r: p.reps, n: p.sets })}</span>`),
      })),
    };
    const grid = ticks.map((t) => `<line x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}" class="gl"/>
      <text x="${padL - 8}" y="${y(t) + 4}" class="ax" text-anchor="end">${num(t)}</text>`).join("");
    const xl = n > 1
      ? `<text x="${x(0)}" y="${H - 6}" class="ax" text-anchor="start">${fmtDay(pts[0].day)}</text>
         <text x="${x(n - 1)}" y="${H - 6}" class="ax" text-anchor="end">${fmtDay(pts[n - 1].day)}</text>`
      : `<text x="${x(0)}" y="${H - 6}" class="ax" text-anchor="middle">${fmtDay(pts[0].day)}</text>`;
    const lines = series.map((s) => {
      const path = s.vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
      const lv = s.vals[n - 1];
      return `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        ${n <= 12 ? s.vals.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${s.color}" class="pt"/>`).join("") : ""}
        <circle cx="${x(n - 1)}" cy="${y(lv)}" r="4.5" fill="${s.color}" class="pt"/>
        <text x="${x(n - 1) + 8}" y="${y(lv) + 4}" class="endl">${num(lv)}${s.unit.trim() === "kg" ? " kg" : ""}</text>`;
    }).join("");
    const first = series[0].vals[0], last = series[0].vals[n - 1];
    const delta = last - first;
    const what = bw ? L("Reps") : L("Working weight");
    const summary = n <= 1 ? L("One session so far")
      : delta === 0 ? L("{what} unchanged over {n} sessions", { what, n })
      : L(delta > 0 ? "{what} up {d} over {n} sessions" : "{what} down {d} over {n} sessions", { what, n, d: num(Math.abs(delta)) + series[0].unit });
    const table = pts.slice().reverse().map((p) => `<tr><td>${fmtDayLong(p.day)}</td><td>${bw ? "bw" : num(p.top) + " kg"} \u00d7 ${p.reps}</td><td>${p.sets}</td><td>${bw ? "\u2013" : num(p.strength) + " kg"}</td></tr>`).join("");
    return `<p class="sub">${esc(ex.name)}: ${summary}</p>
      ${series.length > 1 ? `<ul class="legend">${series.map((s) => `<li><i style="background:${s.color}"></i>${s.label}</li>`).join("")}</ul>` : ""}
      ${this._lineSvg(W, H, padT, padB, grid + xl, lines, `${ex.name}: ${summary}`)}
      <details class="numbers"><summary>${L("Show the numbers")}</summary>
        <table><thead><tr><th>${L("Session")}</th><th>${L("Top set")}</th><th>${L("Sets")}</th><th>${L("Est. max")}</th></tr></thead><tbody>${table}</tbody></table>
      </details>`;
  }

  _progressMulti(list, W) {
    const MAX = 8;
    let shown = list;
    if (list.length > MAX) shown = list.slice().sort((p, q) => q.sessions - p.sessions).slice(0, MAX);
    // stable order (and so stable colours) as you keep training
    shown = shown.slice().sort((p, q) => p.name.localeCompare(q.name));
    const pal = CATS[this._dark ? "dark" : "light"];
    // % change since each exercise's first session: estimated max, or reps for bodyweight
    const series = shown.map((e, k) => {
      const bw = e.points.every((p) => !p.top);
      const val = (p) => (bw ? p.reps : p.strength);
      const base = val(e.points[0]) || 1;
      return {
        name: e.name, bw, color: pal[k % pal.length],
        pts: e.points.map((p) => ({ day: p.day, v: (val(p) / base - 1) * 100, raw: p })),
      };
    });
    const days = [...new Set(series.flatMap((s) => s.pts.map((p) => p.day)))].sort();
    if (!days.length) return `<p class="hint">${L("No sessions yet in this group.")}</p>`;
    const H = 240, padL = 44, padR = 16, padT = 12, padB = 26;
    const t0 = pd(days[0]).getTime(), t1 = pd(days[days.length - 1]).getTime();
    const x = (d) => (t1 === t0 ? padL + (W - padL - padR) / 2 : padL + ((pd(d).getTime() - t0) / (t1 - t0)) * (W - padL - padR));
    const vals = series.flatMap((s) => s.pts.map((p) => p.v));
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    if (hi - lo < 10) { hi += 5; lo -= 5; }
    const ticks = niceTicks(lo, hi, 4);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const y = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
    const pct = (v) => `${v > 0 ? "+" : ""}${Math.round(v)}%`;
    const grid = ticks.map((t) => `<line x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}" class="gl ${t === 0 ? "zero" : ""}"/>
      <text x="${padL - 8}" y="${y(t) + 4}" class="ax" text-anchor="end">${pct(t)}</text>`).join("");
    const xl = `<text x="${padL}" y="${H - 6}" class="ax" text-anchor="start">${fmtDay(days[0])}</text>
      <text x="${W - padR}" y="${H - 6}" class="ax" text-anchor="end">${fmtDay(days[days.length - 1])}</text>`;
    const lines = series.map((s) => {
      const path = s.pts.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
      return `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        ${s.pts.map((p, i) => `<circle cx="${x(p.day)}" cy="${y(p.v)}" r="${i === s.pts.length - 1 ? 4 : 2.5}" fill="${s.color}" class="pt"/>`).join("")}`;
    }).join("");
    this._line = {
      H, padB,
      hits: days.map((d) => {
        const rows = series.map((s) => ({ s, p: s.pts.find((q) => q.day === d) })).filter((r) => r.p);
        return {
          x: x(d),
          top: y(Math.max(...rows.map((r) => r.p.v))),
          html: `<b>${fmtDayLong(d)}</b><br>` + rows.map((r) => `<span class="sw" style="background:${r.s.color}"></span>${esc(r.s.name)}: <b>${pct(r.p.v)}</b> <span class="mute">${r.s.bw ? `${r.p.raw.reps} reps` : `${num(r.p.raw.top)} kg \u00d7 ${r.p.raw.reps}`}</span>`).join("<br>"),
        };
      }),
    };
    const legend = series.map((s) => {
      const last = s.pts[s.pts.length - 1];
      return `<li><button data-act="pick-ex" data-name="${esc(s.name)}" title="${L("Show {ex} on its own", { ex: esc(s.name) })}">
        <i style="background:${s.color}"></i><span>${esc(s.name)}</span><b>${s.pts.length > 1 ? pct(last.v) : "new"}</b></button></li>`;
    }).join("");
    const table = series.map((s) => {
      const f = s.pts[0], l = s.pts[s.pts.length - 1];
      const fmt = (p) => (s.bw ? `${p.raw.reps} reps` : `${num(p.raw.top)} kg, max ${num(p.raw.strength)}`);
      return `<tr><td>${esc(s.name)}</td><td>${fmtDay(f.day)}: ${fmt(f)}</td><td>${fmtDay(l.day)}: ${fmt(l)}</td><td>${pct(l.v)}</td></tr>`;
    }).join("");
    const label = this._grp === "all" ? L("all groups") : gname(this._grp);
    const note = list.length > MAX ? ` ${L("Showing your {n} most-trained exercises; pick a muscle group to see the rest.", { n: MAX })}` : "";
    return `<p class="sub">${L("Change in estimated max since each exercise's first session ({g}). Tap a name to see it on its own.", { g: esc(label) })}${note}</p>
      ${this._lineSvg(W, H, padT, padB, grid + xl, lines, L("Progression of {n} exercises in {g}", { n: series.length, g: label }))}
      <ul class="mlegend">${legend}</ul>
      <details class="numbers"><summary>${L("Show the numbers")}</summary>
        <table><thead><tr><th>${L("Exercise")}</th><th>${L("First")}</th><th>${L("Latest")}</th><th>${L("Change")}</th></tr></thead><tbody>${table}</tbody></table>
      </details>`;
  }

  _lineSvg(W, H, padT, padB, axes, lines, label) {
    return `<div class="chart" id="line-wrap">
        <svg id="line" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
          ${axes}
          <line id="xh" class="xh" x1="0" x2="0" y1="${padT}" y2="${H - padB}" visibility="hidden"/>
          ${lines}
          <rect id="hit" x="0" y="0" width="${W}" height="${H}" fill="transparent"/>
        </svg>
      </div>`;
  }

  _wireLine() {
    const svg = this.shadowRoot.getElementById("line");
    const L = this._line;
    if (!svg || !L || !L.hits.length) return;
    const xh = this.shadowRoot.getElementById("xh");
    const hit = this.shadowRoot.getElementById("hit");
    const move = (e) => {
      const r = svg.getBoundingClientRect();
      const px = e.clientX - r.left;
      let best = L.hits[0], bd = Infinity;
      for (const h of L.hits) { const d = Math.abs(h.x - px); if (d < bd) { bd = d; best = h; } }
      xh.setAttribute("x1", best.x); xh.setAttribute("x2", best.x); xh.setAttribute("visibility", "visible");
      this._showTip(best.html, { left: r.left + best.x - 1, width: 2, top: r.top + best.top, bottom: r.top + L.H - L.padB });
    };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", () => { xh.setAttribute("visibility", "hidden"); this._hideTip(); });
  }

  // Weekly sets ---------------------------------------------------------
  _weekly(a, W) {
    const weeks = a.weeks || [];
    const H = 160, padL = 30, padB = 22, padT = 18;
    const max = Math.max(10, ...weeks.map((w) => w.sets));
    const ticks = niceTicks(0, max, 3);
    const top = ticks[ticks.length - 1];
    const bw = (W - padL) / weeks.length;
    const barW = Math.max(6, Math.min(28, bw - 4));
    const y = (v) => padT + (H - padT - padB) * (1 - v / top);
    const col = SERIES[this._dark ? "dark" : "light"].weight;
    const active = weeks.filter((w) => w.sets);
    const avg = active.length ? Math.round(active.reduce((s, w) => s + w.sets, 0) / active.length) : 0;

    const bars = weeks.map((w, i) => {
      const cx = padL + bw * i + bw / 2;
      const h = Math.max(0, y(0) - y(w.sets));
      const groups = Object.entries(w.by_group).sort((p, q) => q[1] - p[1]).map(([g, c]) => `${gname(g)} ${c}`).join(", ");
      const tip = `<b>${L("Week of {d}", { d: fmtDay(w.start) })}</b><br>${L((w.lifts ?? w.workouts) === 1 ? "{s} sets in 1 workout" : "{s} sets in {n} workouts", { s: w.sets, n: w.lifts ?? w.workouts })}${groups ? `<br><span class="mute">${groups}</span>` : ""}`;
      const isLast = i === weeks.length - 1;
      const r = Math.min(4, barW / 2, h);
      const bar = w.sets
        ? `<path d="M${cx - barW / 2},${y(0)} V${y(w.sets) + r} q0,-${r} ${r},-${r} H${cx + barW / 2 - r} q${r},0 ${r},${r} V${y(0)} Z" fill="${col}" class="${isLast ? "" : "past"}"/>`
        : "";
      return `<g data-tip="${esc(tip)}"><rect x="${cx - bw / 2}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>${bar}
        ${isLast && w.sets ? `<text x="${cx}" y="${y(w.sets) - 6}" class="endl" text-anchor="middle">${w.sets}</text>` : ""}</g>`;
    }).join("");
    const grid = ticks.map((t) => `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${padL - 6}" y="${y(t) + 4}" class="ax" text-anchor="end">${t}</text>`).join("");
    const xl = weeks.length ? `<text x="${padL + bw / 2}" y="${H - 5}" class="ax" text-anchor="start">${fmtDay(weeks[0].start)}</text><text x="${W}" y="${H - 5}" class="ax" text-anchor="end">${L("This week")}</text>` : "";

    return `<section class="panel">
      <h2>${L("Sets per week")}</h2>
      <p class="sub">${avg ? L("About {n} sets in an active week", { n: avg }) : L("No sets logged in the last 12 weeks")}</p>
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L("Sets per week for the last {n} weeks", { n: weeks.length })}">${grid}${bars}${xl}</svg>
    </section>`;
  }

  // Consistency calendar ---------------------------------------------
  _calendar(a, W) {
    const cal = a.calendar || [];
    const ramp = SEQ[this._dark ? "dark" : "light"];
    const nW = Math.ceil(cal.length / 7);
    const gap = 3, labW = 30;
    const cell = Math.max(10, Math.min(24, Math.floor((W - labW - gap * nW) / nW)));
    const H = 7 * (cell + gap) + 22;
    const cells = cal.map((d, i) => {
      const wk = Math.floor(i / 7), dw = i % 7;
      const b = bin(d.sets);
      const fill = b < 0 ? "var(--wc-sunk)" : ramp[b];
      const tip = `<b>${fmtDayLong(d.day)}</b><br>${d.sets ? L("{n} sets: {g}", { n: d.sets, g: d.groups.map(gname).join(", ") }) : L("Rest day")}`;
      return `<rect x="${labW + wk * (cell + gap)}" y="${dw * (cell + gap)}" width="${cell}" height="${cell}" rx="3" fill="${fill}" ${d.day === a.today ? 'class="todaycell"' : ""} data-tip="${esc(tip)}"/>`;
    }).join("");
    const labels = [0, 2, 4].map((dw) => `<text x="0" y="${dw * (cell + gap) + cell - 2}" class="ax">${dow(dw)}</text>`).join("");
    // month labels: one per month start; drop a label crowded by the next one
    const starts = [];
    let lastM = -1;
    for (let wk = 0; wk < nW; wk++) {
      const d = cal[wk * 7]; if (!d) continue;
      const m = pd(d.day).getMonth();
      if (m !== lastM) { starts.push({ wk, m }); lastM = m; }
    }
    const months = starts.filter((s0, k) => !starts[k + 1] || starts[k + 1].wk - s0.wk >= 3)
      .map((s0) => `<text x="${labW + s0.wk * (cell + gap)}" y="${7 * (cell + gap) + 14}" class="ax">${mon(s0.m)}</text>`);
    const trained = cal.filter((d) => d.sets).length;
    const legend = `<div class="scale"><span>${L("Fewer sets")}</span>${ramp.map((c) => `<i style="background:${c}"></i>`).join("")}<span>${L("More")}</span></div>`;
    return `<section class="panel">
      <h2>${L("Consistency")}</h2>
      <p class="sub">${L("{n} training days in the last {w} weeks", { n: trained, w: nW })}</p>
      <svg width="${labW + nW * (cell + gap)}" height="${H}" role="img" aria-label="${L("Training calendar, {n} training days", { n: trained })}">${labels}${cells}${months.join("")}</svg>
      ${legend}
    </section>`;
  }

  // Muscle balance ----------------------------------------------------
  _balance(a) {
    const rows = a.balance || [];
    const max = Math.max(1, ...rows.map((r) => r.sets));
    const col = SERIES[this._dark ? "dark" : "light"].weight;
    const row = (r) => {
      const when = r.days == null ? L("not yet") : r.days === 0 ? L("today") : r.days === 1 ? L("yesterday") : L("{n} days ago", { n: r.days });
      return `<li data-tip="${esc(`<b>${gname(r.group)}</b><br>${L("{n} sets in the last 4 weeks", { n: r.sets })}<br><span class='mute'>${L("Last trained {w}", { w: when })}</span>`)}">
        <span class="bn">${esc(gname(r.group))}</span>
        <span class="track"><i style="width:${(r.sets / max) * 100}%;background:${col}"></i></span>
        <span class="bv">${r.sets}</span>
        <span class="bd">${when}</span>
      </li>`;
    };
    return `<section class="panel">
      <h2>${L("Muscle balance")}</h2>
      <p class="sub">${L("Sets in the last 4 weeks, and when you last trained each group")}</p>
      <ul class="bars">${rows.filter((r) => !r.addon).map(row).join("")}</ul>
      <ul class="bars addon">${rows.filter((r) => r.addon).map(row).join("")}</ul>
    </section>`;
  }

  // Personal bests ----------------------------------------------------
  _bests(a) {
    const prs = a.prs || [];
    if (!prs.length) return `<section class="panel"><h2>${L("Personal bests")}</h2><p class="hint">${L("Your heaviest lifts will collect here.")}</p></section>`;
    return `<section class="panel">
      <h2>${L("Personal bests")}</h2>
      <p class="sub">${L("Heaviest working weight per exercise, most recent first")}</p>
      <ol class="prs">${prs.map((p) => `<li>
        <span class="pn">${esc(p.name)}${p.new ? `<em>${L("New")}</em>` : ""}</span>
        <b>${num(p.weight)} kg</b>
        <time>${fmtDay(p.weight_day)}</time>
      </li>`).join("")}</ol>
    </section>`;
  }
}

function niceTicks(lo, hi, count) {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  if (out[out.length - 1] < hi) out.push(Math.round((out[out.length - 1] + step) * 100) / 100);
  return out;
}

const OV_CSS = `
.ov { position: relative; padding-bottom: 16px; }
.week h1 { margin: 0; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-weight: 400; }
.week h1 b { font: 600 54px/0.9 var(--wc-num); }
.week h1 span { font-size: 18px; }
.sub { margin: 4px 0 12px; color: var(--wc-mute); font-size: 14px; }
.days { list-style: none; margin: 14px 0 0; padding: 0; display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
.days li { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 2px 10px; border-radius: 12px; min-width: 0; }
.days li.today { box-shadow: inset 0 0 0 1px var(--wc-line); }
.days .dow { font-size: 12px; color: var(--wc-mute); }
.days .dot { width: 34px; height: 34px; border-radius: 50%; border: 2px dashed var(--wc-line);
  display: flex; align-items: center; justify-content: center; font: 600 13px/1 var(--wc-num); }
.days li.on .dot { border: 0; background: var(--wc-fill); color: var(--wc-on-fill);
  box-shadow: inset 0 0 0 3px var(--wc-bg), inset 0 0 0 4px color-mix(in srgb, var(--wc-bg) 35%, transparent); }
.days li.future .dot { border-style: solid; opacity: .45; }
.days .gs { font-size: 11px; line-height: 1.25; text-align: center; color: var(--wc-mute); min-height: 2.5em; overflow: hidden; max-width: 100%; text-overflow: ellipsis; }

.grid { display: grid; grid-template-columns: 1fr; gap: 0; margin: 8px -18px 0; }
.ov.wide .grid { grid-template-columns: 1fr 1fr; }
.panel { padding: 18px 18px 10px; border-top: 1px solid var(--wc-line); min-width: 0; }
.ov.wide .panel:nth-child(even):not(.span) { border-left: 1px solid var(--wc-line); }
.panel.span { grid-column: 1 / -1; }
.panel h2 { margin: 0; font-size: 17px; font-weight: 600; }
.phead { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.phead select { font: inherit; font-size: 15px; color: var(--wc-ink); background: var(--wc-sunk); border: 0; border-radius: 10px; padding: 8px 10px; max-width: 100%; }
.filters { display: grid; grid-template-columns: 1fr 1.4fr; gap: 8px; margin: 10px 0 6px; }
.filters label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--wc-mute); min-width: 0; }
.filters select { font: inherit; font-size: 15px; color: var(--wc-ink); background: var(--wc-sunk); border: 0; border-radius: 10px;
  padding: 8px 10px; width: 100%; min-width: 0; }
.ov.wide .filters { max-width: 560px; }
.gl.zero { stroke: var(--wc-mute); stroke-opacity: .6; }
.mlegend { list-style: none; margin: 8px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 2px 16px; }
.mlegend button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 0; border: 0; background: none;
  color: var(--wc-ink); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.mlegend button:hover span { text-decoration: underline; }
.mlegend i { flex: none; width: 12px; height: 3px; border-radius: 2px; }
.mlegend span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mlegend b { font: 600 13px/1 var(--wc-num); }
.legend { list-style: none; margin: 0 0 6px; padding: 0; display: flex; gap: 16px; font-size: 13px; color: var(--wc-mute); }
.legend i { display: inline-block; width: 12px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 6px; }
svg { display: block; overflow: visible; touch-action: pan-y; }
.gl { stroke: var(--wc-line); stroke-width: 1; }
path.past { opacity: .85; }
:host([data-dark]) path.past { opacity: .6; }
:host([data-dark]) .track i { opacity: .8; }
.ax { fill: var(--wc-mute); font-size: 11px; font-family: inherit; }
.endl { fill: var(--wc-ink); font-size: 12px; font-weight: 600; font-family: inherit; }
.pt { stroke: var(--wc-bg); stroke-width: 2; }
.xh { stroke: var(--wc-mute); stroke-width: 1; }
.todaycell { stroke: var(--wc-ink); stroke-width: 1.5; }
.numbers { margin: 8px 0 4px; }
.numbers summary { color: var(--wc-mute); font-size: 14px; cursor: pointer; padding: 4px 0; }
.numbers table { width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 6px; font-variant-numeric: tabular-nums; }
.numbers th { text-align: left; font-weight: 500; color: var(--wc-mute); padding: 4px 6px 4px 0; }
.numbers td { padding: 5px 6px 5px 0; border-top: 1px solid var(--wc-line); }
.scale { display: flex; align-items: center; gap: 3px; margin-top: 8px; font-size: 12px; color: var(--wc-mute); }
.scale i { width: 14px; height: 14px; border-radius: 3px; }
.scale span:first-child { margin-right: 4px; } .scale span:last-child { margin-left: 4px; }
.bars { list-style: none; margin: 0; padding: 0; }
.bars.addon { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--wc-line); }
.bars li { display: grid; grid-template-columns: 76px 1fr 28px 84px; align-items: center; gap: 8px; padding: 5px 0; font-size: 14px; }
.track { height: 8px; border-radius: 4px; background: var(--wc-sunk); overflow: hidden; }
.track i { display: block; height: 100%; border-radius: 4px; }
.bv { text-align: right; font: 600 14px/1 var(--wc-num); }
.bd { color: var(--wc-mute); font-size: 12px; text-align: right; }
.prs { list-style: none; margin: 0; padding: 0; }
.prs li { display: grid; grid-template-columns: 1fr auto 56px; gap: 10px; align-items: baseline; padding: 7px 0; font-size: 14px; }
.prs li + li { border-top: 1px solid var(--wc-line); }
.prs b { font: 600 16px/1 var(--wc-num); }
.prs time { color: var(--wc-mute); font-size: 12px; text-align: right; }
.prs em { font-style: normal; font-size: 11px; font-weight: 600; margin-left: 8px; padding: 2px 6px; border-radius: 999px; background: var(--plate-green); color: #fff; }
.mnav { display: flex; align-items: center; gap: 4px; }
.mnav span { min-width: 9.5em; text-align: center; font-weight: 500; }
.mnav button { width: 36px; height: 36px; border-radius: 50%; border: 1px solid var(--wc-line); background: none; font-size: 20px; line-height: 1; }
.mnav button:disabled { opacity: .3; cursor: default; }
.calbody { display: grid; grid-template-columns: 1fr; gap: 0; }
.mgrid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; max-width: 360px; }
.ov.wide .calbody.open { grid-template-columns: 360px 1fr; gap: 24px; align-items: start; }
.mh { font-size: 11px; color: var(--wc-mute); text-align: center; padding-bottom: 2px; }
.mday { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; min-width: 0;
  height: 44px; padding: 2px; border: 0; border-radius: 8px; background: none; }
.mday:not(.blank):not(:disabled):hover { background: var(--wc-sunk); }
.mday:disabled { opacity: .3; cursor: default; }
.mday .dn { font-size: 11px; color: var(--wc-mute); line-height: 1; font-variant-numeric: tabular-nums; }
.mday.today .dn { color: var(--wc-ink); font-weight: 700; }
.mday .pl { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  font: 600 11px/1 var(--wc-num); }
.mday.on .pl { background: var(--wc-fill); color: var(--wc-on-fill); }
.mday.sel { box-shadow: inset 0 0 0 2px var(--wc-sel-line); }
.dayd { margin: 14px -18px 0; padding: 16px 18px 6px; border-top: 1px solid var(--wc-line); background: var(--wc-sunk); }
.ov.wide .dayd { margin: 0; border-top: 0; border-radius: 12px; }
.dhead { display: flex; align-items: baseline; gap: 10px; }
.dhead h3 { margin: 0; font: 600 22px/1 var(--wc-num); }
.dmsg { color: var(--plate-green); font-size: 13px; font-weight: 600; margin-left: auto; }
.dhead .link { margin-left: 8px; }
.dmsg:empty + .link { margin-left: auto; }
.err { color: var(--error-color, #db4437); font-size: 14px; }
.dex { margin: 14px 0 6px; }
.dex h4 { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
.dex h4 small { font-weight: 400; color: var(--wc-mute); margin-left: 6px; }
.dsets { border-collapse: collapse; width: 100%; max-width: 460px; font-size: 14px; }
.dsets th { text-align: left; font-weight: 500; font-size: 12px; color: var(--wc-mute); padding: 2px 6px 4px 0; }
.dsets td { padding: 3px 6px 3px 0; }
.dsets .sn { color: var(--wc-mute); width: 32px; font-variant-numeric: tabular-nums; }
.dsets input, .dsets select, .addex select {
  font: inherit; font-size: 16px; color: var(--wc-ink); background: var(--wc-bg);
  border: 1px solid var(--wc-line); border-radius: 8px; padding: 7px 8px; width: 100%; min-width: 0; }
.dsets input[data-f="reps"] { max-width: 64px; }
.dsets select { max-width: 76px; min-width: 62px; padding-right: 2px; }
.unit { display: flex; align-items: center; gap: 4px; max-width: 96px; }
.unit span { color: var(--wc-mute); font-size: 12px; }
.del { border: 0; background: none; color: var(--wc-mute); font-size: 15px; padding: 8px; border-radius: 8px; white-space: nowrap; }
.del.armed { color: #fff; background: var(--error-color, #db4437); font-size: 13px; }
.addex { display: flex; flex-direction: column; gap: 4px; margin: 16px 0 12px; font-size: 13px; color: var(--wc-mute); max-width: 460px; }
.stat { margin: 8px 0 0; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.stat b { font: 600 30px/1 var(--wc-num); }
.stat span { color: var(--wc-mute); font-size: 14px; }
.btiles { list-style: none; margin: 10px 0 12px; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 10px; }
.btiles li { display: flex; flex-direction: column; gap: 2px; }
.btiles span { font-size: 12px; color: var(--wc-mute); }
.btiles b { font: 600 22px/1 var(--wc-num); }
.btiles b i { font: 500 12px/1 inherit; font-style: normal; color: var(--wc-mute); margin-left: 3px; font-family: inherit; }
.btiles small { font-size: 12px; color: var(--wc-mute); }
.btiles.derived { margin-top: 0; padding-top: 10px; border-top: 1px solid var(--wc-line); }
.btiles.derived b { font-size: 22px; display: flex; align-items: center; gap: 8px; }
.spark { color: var(--wc-mute); flex: none; }
.spark .last { fill: var(--wc-ink); }
.warn { margin: 6px 0 10px; padding: 10px 12px; border-radius: 10px; font-size: 13px; line-height: 1.4;
  background: color-mix(in srgb, var(--plate-yellow) 16%, transparent); border-left: 4px solid var(--plate-yellow); }
.warn code { font-size: 12px; }
.hline { margin: 2px 0 6px; font-size: 13px; color: var(--wc-mute); display: flex; align-items: center; gap: 10px; }
.hline .link { padding: 0; font-size: 13px; }
.bform { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; align-items: end; margin-top: 12px; }
.bform label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--wc-mute); min-width: 0; }
.bform select, .bform input { font: inherit; font-size: 16px; color: var(--wc-ink); background: var(--wc-sunk);
  border: 1px solid transparent; border-radius: 10px; padding: 9px 10px; width: 100%; min-width: 0; }
.bform .unit { max-width: none; }
.bform .add-btn { height: 42px; padding: 0 16px; grid-column: auto; }
.exp .add-btn { grid-column: auto; }
.add-btn { border-radius: 12px; border: 1px solid var(--wc-ink); background: none; font-weight: 600; color: var(--wc-ink); cursor: pointer; }
.add-btn.small { height: 36px; padding: 0 14px; font-size: 14px; }
.add-btn:disabled { opacity: .5; }
.brecent { list-style: none; margin: 6px 0 0; padding: 0; }
.brecent li { display: grid; grid-template-columns: 56px 1fr auto auto; gap: 8px; align-items: center; font-size: 14px; padding: 2px 0; }
.brecent time { color: var(--wc-mute); font-size: 12px; }
.files { list-style: none; margin: 4px 0 0; padding: 0; display: flex; gap: 20px; flex-wrap: wrap; }
.files a { color: var(--wc-link); font-weight: 500; }
.files small { color: var(--wc-mute); margin-left: 6px; }
.wtog { width: 30px; height: 30px; border-radius: 50%; border: 1px dashed var(--wc-line); background: none; color: var(--wc-mute);
  font: 600 11px/1 var(--wc-num); padding: 0; }
.wtog.on { border: 2px solid var(--plate-yellow); color: var(--wc-ink); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.tip { position: absolute; left: 0; top: 0; z-index: 5; pointer-events: none; max-width: 240px;
  background: var(--wc-fill); color: var(--wc-on-fill); border-radius: 8px; padding: 7px 10px; font-size: 13px; line-height: 1.35;
  box-shadow: 0 4px 14px rgba(0,0,0,.25); }
.tip .mute { opacity: .75; }
.tip .sw { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
[data-tip] { cursor: default; }

.atiles { display: grid; grid-template-columns: 1fr; gap: 14px; margin: 10px 0 12px; }
.ov.wide .atiles { grid-template-columns: 1fr 1fr; }
.atile { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.alab { font-size: 13px; color: var(--wc-mute); }
.abig { margin: 0; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.abig b { font: 600 34px/1 var(--wc-num); }
.abig span { color: var(--wc-mute); font-size: 14px; }
.atile small { font-size: 12px; color: var(--wc-mute); }
.agoal { height: 10px; border-radius: 5px; }
.agoal i { background: var(--wc-fill); }
.agoal i.met { background: var(--plate-green); }
.akcal { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; max-width: 320px; }
.akcal li { display: flex; flex-direction: column; gap: 2px; }
.akcal span { font-size: 12px; color: var(--wc-mute); }
.akcal b { font: 600 17px/1 var(--wc-num); }
.sbar { fill: var(--wc-fill); opacity: .55; }
.sbar.met { fill: var(--plate-green); opacity: .85; }
.sbar.now { opacity: 1; }
.goalline { stroke: var(--wc-mute); stroke-width: 1; stroke-dasharray: 4 4; }
.agrid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto; max-width: 560px; }
.anudge .unit { gap: 8px; }
.anudge input[type=checkbox] { width: 20px; height: 20px; flex: none; padding: 0; }
.aset code { font-size: 12px; }
.link.quiet { padding: 0 4px; }
@media (max-width: 600px) { .agrid { grid-template-columns: 1fr 1fr; } .agrid .add-btn { grid-column: 1 / -1; } }

/* ======== home-dashboard look ======== */
.wc.ov { padding: 0; }
.week { padding: 4px 2px 0; }
.week h1 b { font: 500 clamp(56px, 9vw, 84px)/.9 var(--display); letter-spacing: -.03em; }
.week h1 span { font-size: 17px; color: var(--muted); }
.sub { color: var(--muted); font-size: 15px; }
.days li { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-md); }
.days li.today { box-shadow: none; border-color: var(--lamp); }
.days .dot { border-color: #3b4657; font: 600 14px/1 var(--display); }
.days li.on .dot { background: var(--lamp); color: #1b1406; box-shadow: none; }
.grid { gap: 16px; margin: 18px 0 0; }
.panel { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 18px 18px 14px; }
.ov.wide .panel:nth-child(even):not(.span) { border-left: 1px solid var(--line); }
.panel h2 { font: 600 19px/1.2 var(--display); letter-spacing: -.01em; }
.phead select, .filters select, .bform select, .bform input, .dsets input, .dsets select, .addex select {
  background: var(--surface-2); border: 1px solid var(--line); color: var(--text); }
.gl { stroke: #26303d; }
.pt { stroke: var(--surface); }
.todaycell { stroke: var(--lamp); }
.endl { fill: var(--text); }
.track { background: var(--surface-2); }
.bv, .prs b, .stat b, .btiles b { font-family: var(--display); font-weight: 600; letter-spacing: -.02em; }
.prs li + li, .numbers td, .bars.addon, .btiles.derived { border-color: var(--line); }
.prs em { background: var(--presence); color: #0c1d1a; }
.mnav button { border-color: var(--line); background: var(--surface-2); color: var(--text); }
.mday.on .pl { background: var(--lamp); color: #1b1406; }
.mday.sel { box-shadow: inset 0 0 0 2px var(--lamp); }
.mday.today .dn { color: var(--lamp); }
.dayd { background: var(--surface-2); }
.ov.wide .dayd { border-radius: var(--r-md); }
.dhead h3 { font: 600 24px/1 var(--display); letter-spacing: -.02em; }
.dmsg { color: var(--presence); }
.del.armed { background: var(--alert); }
.err { color: var(--alert); }
.add-btn { background: var(--surface-2); border: 1px solid var(--line); color: var(--text); }
.warn { background: var(--lamp-soft); border-left-color: var(--lamp); }
.wtog.on { border-color: var(--lamp); }
.files a { color: var(--lamp); }
.tip { background: #0c1118; color: var(--text); border: 1px solid var(--line); box-shadow: 0 8px 24px rgba(0,0,0,.4); }
.abig b, .akcal b { font-family: var(--display); letter-spacing: -.02em; }
.agoal i, .sbar { background: var(--lamp); fill: var(--lamp); }
.agoal i.met, .sbar.met { background: var(--presence); fill: var(--presence); }
.goalline { stroke: #7a8696; }

/* ---- cardio ---- */
.cbar { fill: var(--presence); }
.cbar.past { opacity: .75; }
.goal-l { stroke: var(--lamp); stroke-dasharray: 4 4; stroke-width: 1; }
.goal-t { fill: var(--lamp); }
.cacts { list-style: none; margin: 10px 0 4px; padding: 0; }
.cacts li { display: flex; flex-direction: column; gap: 2px; padding: 8px 0; font-size: 14px; }
.cacts li + li { border-top: 1px solid var(--line); }
.cacts li > span:first-child { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.cacts b { font-weight: 500; }
.cacts small, .cacts .cl { color: var(--muted); font-size: 13px; }
.cacts em { font-style: normal; margin-left: 6px; }
.cacts .pos { color: var(--presence); } .cacts .neg { color: var(--guest); }
.ctoday { list-style: none; margin: 4px 0; padding: 0; }
.ctoday li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0; font-size: 14px; }
.ctoday span { color: var(--muted); }
.ctoday b { color: var(--text); font-weight: 500; margin-right: 4px; }
.mday.c .pl { box-shadow: 0 0 0 2px var(--presence); }
.mday.conly .pl { background: rgba(92,200,180,.25) !important; }
.days li.conly .dot { background: rgba(92,200,180,.25) !important; color: var(--text) !important; font-size: 11px; }
`;

if (!customElements.get("workout-overview-card")) customElements.define("workout-overview-card", WorkoutOverviewCard);
if (!window.customCards.some((c) => c.type === "workout-overview-card")) window.customCards.push({
  type: "workout-overview-card",
  name: "Workout overview card",
  description: "Weekly overview, consistency calendar, muscle balance and weight progression.",
});

/* ======================================================================
 * workout-meds-card: medication and supplement reminders.
 *   type: custom:workout-meds-card
 * ==================================================================== */

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WD1 = ["M", "T", "W", "T", "F", "S", "S"];
const WD1_NL = ["M", "D", "W", "D", "V", "Z", "Z"];

/** Same wording as the server's describe(), for the live preview in the form. */
function medDescribe(s) {
  if (s.repeat === "none") return L("As needed");
  const t = [...new Set(s.times.filter(Boolean))].sort();
  if (!t.length) return L("Add a time");
  const at = " " + L("at {t}", { t: t.length > 1 ? t.slice(0, -1).join(", ") + ` ${L("and")} ` + t[t.length - 1] : t[0] });
  let base;
  if (s.repeat === "daily") base = s.every > 1 ? L("Every {n} days", { n: s.every }) : L("Every day");
  else {
    const d = [...s.days].sort();
    if (!d.length) return L("Pick at least one day");
    const names = d.join() === "0,1,2,3,4" ? L("weekdays") : d.map((x) => dow(x)).join(", ");
    base = L(s.every > 1 ? "Every {n} weeks on {d}" : "Every week on {d}", { n: s.every, d: names });
    if (d.length === 7 && s.every === 1) base = L("Every day");
  }
  return base + at + (s.end ? `, ${L("until {d}", { d: fmtDay(s.end) })}` : "");
}

const blankMed = () => ({
  med_id: null, name: "", kind: "medication", dose: "", note: "", echo: true,
  schedule: { repeat: "daily", every: 1, days: [0, 1, 2, 3, 4], times: ["08:00"], start: localISO(0), end: null },
});

class WorkoutMedsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._form = null;      // med being added or edited
    this._dayIdx = 0;       // 0 = today, 1 = yesterday ... 13
    this._edit = null;      // dose being edited: "med_id|due" or "log:<id>"
    this._err = "";
    this._msg = "";
    loadFont();
    this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
    this.shadowRoot.addEventListener("input", (e) => this._onInput(e));
    this.shadowRoot.addEventListener("change", (e) => this._onInput(e));
  }

  setConfig(c) { this._config = c || {}; }
  getCardSize() { return 8; }
  getGridOptions() { return { columns: "full" }; }

  connectedCallback() {
    this._onStore = () => this._update();
    WT.listeners.add(this._onStore);
    // statuses change with the clock (upcoming -> due)
    this._clock = setInterval(() => { this._key = null; this._update(); }, 60000);
  }

  disconnectedCallback() {
    WT.listeners.delete(this._onStore);
    clearInterval(this._clock);
  }

  set hass(hass) {
    this._hass = hass;
    WT.ensure(hass);
    this._update();
  }

  _data() { return wtGet(this._hass, "meds")?.attributes || null; }

  _update() {
    const st = wtGet(this._hass, "meds");
    const key = `${st?.last_updated || "-"}|${WT.current()}`;
    if (key === this._key) return;
    this._key = key;
    this._render();
  }

  async _do(service, data, ok) {
    this._err = "";
    try {
      await wtCall(this._hass, service, data);
      this._msg = ok || "";
      if (ok) this._render();
      return true;
    } catch (err) {
      this._err = String(err?.message || err);
      this._render();
      return false;
    }
  }

  _onClick(e) {
    const b = e.target.closest("[data-a]");
    if (!b || b.disabled) return;
    const a = b.dataset.a;
    const f = this._form;
    const d = this._data() || {};
    switch (a) {
      case "taken":
      case "skip":
        // today: taken now; on a past day: taken at the dose time (change it with Edit)
        this._do("workout_med_log", { med_id: Number(b.dataset.id), status: a === "taken" ? "taken" : "skipped",
          due: b.dataset.due || null, ...(this._dayIdx ? { at: b.dataset.due } : {}) });
        break;
      case "day-prev": this._dayIdx = Math.min(13, this._dayIdx + 1); this._edit = null; this._render(); break;
      case "day-next": this._dayIdx = Math.max(0, this._dayIdx - 1); this._edit = null; this._render(); break;
      case "dose-edit": this._edit = b.dataset.key; this._render(); break;
      case "dose-cancel": this._edit = null; this._render(); break;
      case "dose-status": {
        const row = b.closest(".dedit");
        row.querySelectorAll("[data-a=dose-status]").forEach((x) => x.classList.toggle("sel", x === b));
        break;
      }
      case "dose-save": {
        const row = b.closest(".dedit");
        const status = row.querySelector("[data-a=dose-status].sel")?.dataset.v || "taken";
        const at = row.querySelector("input[type=time]")?.value || null;
        const done = () => { this._edit = null; this._render(); };
        if (b.dataset.log) this._do("workout_med_update", { log_id: Number(b.dataset.log), status, at }, L("Saved.")).then((ok) => ok && done());
        else this._do("workout_med_log", { med_id: Number(b.dataset.id), status, due: b.dataset.due, at }, L("Saved.")).then((ok) => ok && done());
        break;
      }
      case "times-n": {
        const presets = { 1: ["08:00"], 2: ["08:00", "20:00"], 3: ["08:00", "14:00", "20:00"], 4: ["08:00", "12:00", "16:00", "20:00"] };
        f.schedule.times = [...presets[b.dataset.v]];
        this._render();
        break;
      }
      case "undo": this._edit = null; this._do("workout_med_undo", { log_id: Number(b.dataset.log) }); break;
      case "log-now": {
        const m = (d.meds || []).find((x) => x.id === Number(b.dataset.id));
        this._do("workout_med_log", { med_id: Number(b.dataset.id), status: "taken" }, L("Logged {m}.", { m: m ? m.name : L("it") }));
        break;
      }
      case "add": this._form = blankMed(); this._err = ""; this._render(); this._focus("m-name"); break;
      case "edit": {
        const m = (d.meds || []).find((x) => x.id === Number(b.dataset.id));
        if (!m) return;
        this._form = { med_id: m.id, name: m.name, kind: m.kind, dose: m.dose, note: m.note, echo: m.echo,
          schedule: { ...m.schedule, days: m.schedule.days.length ? [...m.schedule.days] : [0, 1, 2, 3, 4],
            times: m.schedule.times.length ? [...m.schedule.times] : ["08:00"] } };
        this._err = "";
        this._render();
        this.shadowRoot.querySelector(".form-card")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        break;
      }
      case "cancel": this._form = null; this._err = ""; this._render(); break;
      case "save": this._save(); break;
      case "pause": this._do("workout_med_pause", { med_id: Number(b.dataset.id), paused: b.dataset.on !== "1" }); break;
      case "delete":
        if (confirm(L("Delete {m}? Its history is kept.", { m: b.dataset.name }))) this._do("workout_med_delete", { med_id: Number(b.dataset.id) });
        break;
      case "kind": f.kind = b.dataset.v; this._render(); break;
      case "repeat": f.schedule.repeat = b.dataset.v; this._render(); break;
      case "day": {
        const v = Number(b.dataset.v);
        const days = f.schedule.days;
        f.schedule.days = days.includes(v) ? days.filter((x) => x !== v) : [...days, v];
        this._render();
        break;
      }
      case "time-add": {
        const last = f.schedule.times[f.schedule.times.length - 1] || "08:00";
        const h = (Number(last.slice(0, 2)) + 12) % 24;
        f.schedule.times.push(`${String(h).padStart(2, "0")}${last.slice(2)}`);
        this._render();
        break;
      }
      case "time-del": f.schedule.times.splice(Number(b.dataset.i), 1); this._render(); break;
      case "end": f.schedule.end = b.dataset.v === "on" ? (f.schedule.end || localISO(30)) : null; this._render(); break;
      case "echo": f.echo = !f.echo; this._render(); break;
      case "dismiss": this._msg = ""; this._err = ""; this._render(); break;
    }
  }

  _onInput(e) {
    const t = e.target;
    const f = this._form;
    if (!f) return;
    if (t.dataset.time !== undefined) {           // time boxes have no id
      f.schedule.times[Number(t.dataset.time)] = t.value;
      const p = this.shadowRoot.getElementById("m-preview");
      if (p) p.textContent = medDescribe(f.schedule);
      return;
    }
    if (!t.id) return;
    if (t.id === "m-name") f.name = t.value;
    else if (t.id === "m-dose") f.dose = t.value;
    else if (t.id === "m-note") f.note = t.value;
    else if (t.id === "m-every") f.schedule.every = Math.max(1, Math.min(365, Number(t.value) || 1));
    else if (t.id === "m-start" && t.value) f.schedule.start = t.value;
    else if (t.id === "m-end" && t.value) f.schedule.end = t.value;
    else return;
    const p = this.shadowRoot.getElementById("m-preview");
    if (p) p.textContent = medDescribe(f.schedule);
  }

  async _save() {
    const f = this._form;
    if (!f.name.trim()) { this._err = L("Give it a name."); this._render(); this._focus("m-name"); return; }
    const s = f.schedule;
    const schedule = { repeat: s.repeat, every: s.every, days: s.days, times: s.times.filter(Boolean),
      start: s.start, end: s.end };
    const ok = await this._do("workout_med_save", {
      ...(f.med_id ? { med_id: f.med_id } : {}), name: f.name.trim(), kind: f.kind, dose: f.dose, note: f.note,
      echo: f.echo, schedule,
    }, f.med_id ? L("Saved {m}.", { m: f.name.trim() }) : L("Added {name}.", { name: f.name.trim() }));
    if (ok) { this._form = null; this._render(); }
  }

  _focus(id) { this.shadowRoot.getElementById(id)?.focus(); }

  // --------------------------------------------------------------- render
  _render() {
    if (!this._hass) return;
    const d = this._data();
    if (!d) {
      wtBody(this, CSS + MEDS_CSS).innerHTML = `<div class="wc"><div class="card"><p class="hint">${
        WT.integration(this._hass) ? L("Loading\u2026") : "Medication reminders need the Workout Tracker integration."}</p></div></div>`;
      return;
    }
    wtBody(this, CSS + MEDS_CSS).innerHTML = `<div class="wc"><div class="mcols">
      <div class="card today">${this._today(d)}</div>
      <div class="mside">
        ${this._form ? `<div class="card form-card">${this._formHtml()}</div>` : ""}
        <div class="card">${this._list(d)}</div>
        ${d.recent.length ? `<div class="card">${this._recent(d)}</div>` : ""}
      </div>
    </div></div>`;
  }

  _flash() {
    if (!this._msg && !this._err) return "";
    return `<div class="flash ${this._err ? "err" : ""}" role="status"><span>${esc(this._err || this._msg)}</span>
      <button class="x" data-a="dismiss" aria-label="${L("Dismiss")}">\u00D7</button></div>`;
  }

  _today(d) {
    const days = d.days || [{ day: localISO(0), doses: d.today }];
    const idx = Math.min(this._dayIdx, days.length - 1);
    const view = days[idx];
    const isToday = idx === 0;
    const label = isToday ? L("Today") : idx === 1 ? L("Yesterday") : fmtDayLong(view.day);
    const sched = view.doses.filter((x) => !x.as_needed);
    const loggedAN = view.doses.filter((x) => x.as_needed);
    const asNeeded = d.meds.filter((m) => m.schedule.repeat === "none" && !m.paused);
    const row = (x) => {
      const key = x.log_id && x.as_needed ? `log:${x.log_id}` : `${x.med_id}|${x.due}`;
      const what = `<b>${esc(x.name)}</b>${x.dose ? ` <span>${esc(x.dose)}</span>` : ""}${x.note ? `<small>${esc(x.note)}</small>` : ""}`;
      if (this._edit === key) {
        const st = x.status === "skipped" ? "skipped" : "taken";
        const at = x.at || (isToday && x.status === "due" ? `${String(new Date().getHours()).padStart(2, "0")}:${String(new Date().getMinutes()).padStart(2, "0")}` : x.time);
        return `<li class="dose dedit"><time>${esc(x.time)}</time><div class="what">${what}
          <div class="erow"><div class="seg"><button class="${st === "taken" ? "sel" : ""}" data-a="dose-status" data-v="taken">${L("Taken")}</button><button class="${st === "skipped" ? "sel" : ""}" data-a="dose-status" data-v="skipped">${L("Skipped")}</button></div>
            <label class="inl">${L("at")} <input type="time" value="${esc(at)}" aria-label="${L("Taken at")}"></label></div>
          <div class="erow"><button class="btn solid" data-a="dose-save" data-id="${x.med_id}" data-due="${esc(x.due || "")}" ${x.log_id ? `data-log="${x.log_id}"` : ""}>${L("Save")}</button>
            ${x.log_id ? `<button class="link quiet" data-a="undo" data-log="${x.log_id}">${x.as_needed ? L("Delete") : L("Clear")}</button>` : ""}
            <button class="link quiet" data-a="dose-cancel">${L("Cancel")}</button></div></div></li>`;
      }
      let right;
      const edit = `<button class="link quiet" data-a="dose-edit" data-key="${esc(key)}">${L("Edit")}</button>`;
      if (x.status === "taken") right = `<span class="st ok">\u2713 ${L("Taken")} ${esc(x.at || "")}</span>${edit}`;
      else if (x.status === "skipped") right = `<span class="st">${L("Skipped")}</span>${edit}`;
      else right = `${x.status === "missed" ? `<span class="st bad">${L("Missed")}</span>` : ""}
        <button class="btn ${x.status === "due" ? "solid" : ""}" data-a="taken" data-id="${x.med_id}" data-due="${esc(x.due)}">${L("Taken")}</button>
        <button class="link quiet" data-a="skip" data-id="${x.med_id}" data-due="${esc(x.due)}">${L("Skip")}</button>${edit}`;
      return `<li class="dose ${x.status}"><time>${esc(x.time)}</time><div class="what">${what}</div><div class="acts">${right}</div></li>`;
    };
    const pct = d.adherence;
    const echo = !d.echo ? L("No Echo found, so reminders go to your phone only.")
      : L(d.echo.via === "say" ? "Reminders go to your phone{p}, and to the Echo in the house personality when you're home." : "Reminders go to your phone{p}, and to the Echo when you're home.", { p: d.phone ? "" : L(" (no phone found)") });
    return `<div class="thead">
        <div class="dnav"><button data-a="day-prev" ${idx >= days.length - 1 ? "disabled" : ""} aria-label="${L("Previous day")}">\u2039</button>
          <h2>${esc(label)}</h2>
          <button data-a="day-next" ${isToday ? "disabled" : ""} aria-label="${L("Next day")}">\u203A</button></div>
        ${pct != null ? `<span class="pill" title="${L("Doses taken of all scheduled doses, last 30 days")}">${L("{p}% taken \u00b7 30 days", { p: pct })}</span>` : ""}</div>
      ${this._flash()}
      ${sched.length ? `<ol class="doses">${sched.map(row).join("")}</ol>` : `<p class="hint">${d.meds.length ? (isToday ? L("Nothing scheduled today.") : L("Nothing scheduled that day.")) : L("No medicines yet. Add your first one.")}</p>`}
      ${loggedAN.length && !isToday ? `<h3>${L("As needed")}</h3><ol class="doses">${loggedAN.map(row).join("")}</ol>` : ""}
      ${asNeeded.length && isToday ? `<h3>${L("As needed")}</h3><ul class="an">${asNeeded.map((m) => {
        const n = loggedAN.filter((x) => x.med_id === m.id);
        return `<li><div class="what"><b>${esc(m.name)}</b>${m.dose ? ` <span>${esc(m.dose)}</span>` : ""}${n.length ? `<small>${L("Today at")} ${n.map((x) => `<button class="link quiet tiny" data-a="dose-edit" data-key="log:${x.log_id}">${esc(x.time)}</button>`).join(", ")}</small>` : ""}</div>
          <button class="btn" data-a="log-now" data-id="${m.id}">${L("Took one")}</button></li>
          ${n.filter((x) => this._edit === `log:${x.log_id}`).map(row).join("")}`;
      }).join("")}</ul>` : ""}
      <p class="foot">${esc(echo)}${isToday ? "" : ` ${L("Tap Taken to mark a past dose; Edit to change the time.")}`}</p>`;
  }

  _dots(m) {
    return `<span class="dots" aria-label="${L("Last 14 days")}">${m.history.map((h) => {
      let c = "none";
      if (h.doses) {
        if (h.missed) c = "missed";
        else if (h.taken === h.doses) c = "taken";
        else if (h.skipped && !h.due && !h.upcoming) c = "skipped";
        else if (h.taken) c = "part";
        else c = "open";
      }
      return `<i class="${c}" title="${fmtDayLong(h.day)}: ${h.doses ? L("{a} of {b} taken", { a: h.taken, b: h.doses }) : L("nothing scheduled")}"></i>`;
    }).join("")}</span>`;
  }

  _list(d) {
    const items = d.meds.map((m) => `<li class="${m.paused ? "paused" : ""}">
      <div class="mhead"><button class="mname" data-a="edit" data-id="${m.id}" title="${L("Edit")}">${esc(m.name)}</button><span class="tag ${m.kind}">${m.kind === "supplement" ? L("Supplement") : L("Medication")}</span>
        ${m.paused ? `<span class="tag">${L("Paused")}</span>` : ""}
        ${m.adherence != null ? `<span class="pct">${m.adherence}%</span>` : ""}</div>
      <p class="sub">${esc([m.dose, m.note].filter(Boolean).join(" \u00B7 "))}</p>
      <p class="sched">${esc(nl() ? medDescribe(m.schedule) : m.summary)}${m.echo && m.schedule.repeat !== "none" ? "" : m.schedule.repeat !== "none" ? ` \u00b7 ${L("phone only")}` : ""}</p>
      ${m.schedule.repeat !== "none" ? this._dots(m) : ""}
      <div class="macts">
        <button class="link" data-a="edit" data-id="${m.id}">${L("Edit medicine & schedule")}</button>
        <button class="link quiet" data-a="pause" data-id="${m.id}" data-on="${m.paused ? "1" : "0"}">${m.paused ? L("Resume") : L("Pause")}</button>
        <button class="link quiet" data-a="delete" data-id="${m.id}" data-name="${esc(m.name)}">${L("Delete")}</button>
      </div>
    </li>`).join("");
    return `<div class="thead"><h2>${L("Medicines & supplements")}</h2>
        ${this._form ? "" : `<button class="btn solid" data-a="add">+ ${L("Add")}</button>`}</div>
      ${items ? `<ul class="meds">${items}</ul>` : `<p class="hint">${L("Add a medicine or supplement, pick when you take it, and you'll get reminders.")}</p>`}
      ${items ? `<p class="legend"><i class="taken"></i>${L("taken")} <i class="part"></i>${L("partly")} <i class="missed"></i>${L("missed")} <i class="skipped"></i>${L("skipped")}</p>` : ""}`;
  }

  _formHtml() {
    const f = this._form;
    const s = f.schedule;
    const seg = (act, v, label, on) => `<button class="${on ? "sel" : ""}" data-a="${act}" data-v="${v}" aria-pressed="${on}">${label}</button>`;
    return `<h2>${f.med_id ? L("Edit {m}", { m: esc(f.name) }) : L("Add a medicine or supplement")}</h2>
      ${this._err ? `<p class="ferr">${esc(this._err)}</p>` : ""}
      <div class="f2">
        <label class="span">${L("Name")}<input id="m-name" value="${esc(f.name)}" placeholder="${L("e.g. Vitamin D")}" maxlength="60" autocomplete="off"></label>
        <div class="span"><span class="lbl">${L("Type")}</span><div class="seg">${seg("kind", "medication", L("Medication"), f.kind === "medication")}${seg("kind", "supplement", L("Supplement"), f.kind === "supplement")}</div></div>
        <label>${L("Dose")}<input id="m-dose" value="${esc(f.dose)}" placeholder="${L("1 tablet, 500 mg")}" maxlength="40" autocomplete="off"></label>
        <label>${L("Note")}<input id="m-note" value="${esc(f.note)}" placeholder="${L("with food")}" maxlength="120" autocomplete="off"></label>
      </div>
      <div class="rec">
        <span class="lbl">${L("Repeat")}</span>
        <div class="seg">${seg("repeat", "daily", L("Daily"), s.repeat === "daily")}${seg("repeat", "weekly", L("Weekly"), s.repeat === "weekly")}${seg("repeat", "none", L("As needed"), s.repeat === "none")}</div>
        ${s.repeat === "none" ? `<p class="hint">${L("No reminders. Log a dose from Today when you take one.")}</p>` : `
          <div class="every">${L("Every")} <input id="m-every" type="number" min="1" max="365" inputmode="numeric" value="${s.every}"> ${s.repeat === "daily" ? L("day(s)") : L("week(s)")}</div>
          ${s.repeat === "weekly" ? `<div class="wdays" role="group" aria-label="${L("Weekdays")}">${(nl() ? WD1_NL : WD1).map((l, i) => `<button class="${s.days.includes(i) ? "sel" : ""}" data-a="day" data-v="${i}" aria-pressed="${s.days.includes(i)}" title="${dow(i)}">${l}</button>`).join("")}</div>` : ""}
          <span class="lbl">${L("Times a day")}</span>
          <div class="seg">${[1, 2, 3, 4].map((n) => seg("times-n", n, n === 1 ? L("Once") : n === 2 ? L("Twice") : `${n}\u00d7`, s.times.length === n)).join("")}</div>
          <span class="lbl">${L("At")}</span>
          <div class="times">${s.times.map((t, i) => `<span class="time"><input type="time" data-time="${i}" value="${esc(t)}" aria-label="${L("Time {n}", { n: i + 1 })}">${s.times.length > 1 ? `<button class="x" data-a="time-del" data-i="${i}" aria-label="${L("Remove this time")}">\u00D7</button>` : ""}</span>`).join("")}
            <button class="link" data-a="time-add">+ ${L("Add a time")}</button></div>
          <div class="range">
            <label>${L("Starts")}<input id="m-start" type="date" value="${esc(s.start)}"></label>
            <div><span class="lbl">${L("Ends")}</span><div class="seg">${seg("end", "never", L("Never"), !s.end)}${seg("end", "on", L("On a date"), !!s.end)}</div></div>
            ${s.end ? `<label>${L("Last day")}<input id="m-end" type="date" value="${esc(s.end)}" min="${esc(s.start)}"></label>` : ""}
          </div>
          <button class="toggle" data-a="echo" aria-pressed="${f.echo}"><span class="sw ${f.echo ? "on" : ""}"></span>${L("Also say it on the Echo when I'm home")}</button>`}
      </div>
      <p class="preview" id="m-preview">${esc(medDescribe(s))}</p>
      <div class="fbtns"><button class="btn solid" data-a="save">${f.med_id ? L("Save") : L("Add")}</button><button class="link quiet" data-a="cancel">${L("Cancel")}</button></div>`;
  }

  _recent(d) {
    return `<details class="recent"><summary>${L("Recent doses")}</summary><ul>${d.recent.map((l) => `<li>
      <time>${esc(fmtDayLong(l.ts.slice(0, 10)))} ${esc(l.ts.slice(11, 16))}</time><span>${esc(l.name)}</span>
      <span class="${l.status === "taken" ? "ok" : ""}">${l.status === "taken" ? L("taken") : L("skipped")}${l.due ? ` (${L("{t} dose", { t: esc(l.due.slice(11)) })})` : ""}</span></li>`).join("")}</ul></details>`;
  }
}

const MEDS_CSS = `
.mcols { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
.mside { display: grid; gap: 16px; min-width: 0; }
@container (min-width: 880px) { .mcols { grid-template-columns: minmax(320px, 1fr) minmax(360px, 1fr); } }
.card { padding-bottom: 16px; }
.thead { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
h2 { margin: 0; font: 600 22px/1.2 var(--display); letter-spacing: -.01em; }
h3 { margin: 16px 0 6px; font-size: 13px; font-weight: 500; color: var(--muted); }
.pill { font-size: 13px; padding: 5px 10px; border-radius: 999px; background: rgba(92,200,180,.14); color: var(--presence); white-space: nowrap; }
.btn { height: 38px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface-2); color: var(--text); font-weight: 600; white-space: nowrap; flex: none; }
.btn.solid { background: var(--lamp); border-color: var(--lamp); color: #1b1406; }
.flash { display: flex; justify-content: space-between; gap: 10px; align-items: center; margin: 0 0 12px; padding: 10px 12px;
  border-radius: 12px; background: rgba(92,200,180,.14); font-size: 14px; }
.flash.err { background: rgba(240,96,90,.16); }
.x { border: 0; background: none; color: var(--muted); font-size: 20px; line-height: 1; padding: 0 4px; }
.doses { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.dose { display: grid; grid-template-columns: 58px 1fr auto; gap: 12px; align-items: center; padding: 12px 12px 12px 14px;
  border-radius: var(--r-md); background: var(--surface-2); border-left: 3px solid transparent; }
.dose time { font: 500 20px/1 var(--display); letter-spacing: -.02em; color: var(--muted); }
.dose.due { border-left-color: var(--lamp); }
.dose.due time { color: var(--lamp); }
.dose.taken { opacity: .85; }
.dose.taken time { color: var(--presence); }
.dose.skipped { opacity: .6; }
.what { min-width: 0; display: flex; flex-direction: column; }
.what b { font-weight: 600; }
.what span { color: var(--muted); font-size: 14px; }
.what b + span { display: inline; }
.what small { color: var(--muted); font-size: 12px; }
.acts { display: flex; align-items: center; gap: 10px; }
.st { font-size: 13px; color: var(--muted); white-space: nowrap; }
.st.ok { color: var(--presence); font-weight: 600; }
.an { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.an li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: var(--r-md); background: var(--surface-2); }
.foot { margin: 14px 0 0; font-size: 12px; color: var(--faint); }
.meds { list-style: none; margin: 0; padding: 0; }
.meds li { padding: 12px 0; }
.meds li + li { border-top: 1px solid var(--line); }
.meds li.paused { opacity: .55; }
.mhead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mhead b { font: 600 18px/1.2 var(--display); }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--surface-2); color: var(--muted); }
.tag.supplement { color: var(--presence); }
.tag.medication { color: var(--guest); }
.pct { margin-left: auto; font: 600 16px/1 var(--display); color: var(--text); }
.sub { margin: 4px 0 0; color: var(--muted); font-size: 14px; }
.sub:empty { display: none; }
.sched { margin: 4px 0 8px; font-size: 14px; }
.dots { display: flex; gap: 4px; }
.dots i, .legend i { width: 14px; height: 14px; border-radius: 4px; background: var(--surface-2); display: inline-block; }
.dots i.taken, .legend i.taken { background: var(--presence); }
.dots i.part, .legend i.part { background: var(--lamp); }
.dots i.missed, .legend i.missed { background: var(--alert); }
.dots i.skipped, .legend i.skipped { background: #4a5566; }
.dots i.open { box-shadow: inset 0 0 0 2px var(--lamp); background: none; }
.dots i.none { background: transparent; box-shadow: inset 0 0 0 1px var(--line); }
.legend { margin: 10px 0 0; font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.legend i { width: 10px; height: 10px; margin-left: 6px; }
.legend i:first-child { margin-left: 0; }
.macts { display: flex; gap: 16px; margin-top: 6px; flex-wrap: wrap; }
.mname { font: 600 18px/1.2 var(--display); color: var(--text); background: none; border: 0; padding: 0; text-align: left; }
.dnav { display: flex; align-items: center; gap: 6px; }
.dnav button { width: 34px; height: 34px; border-radius: 50%; border: 1px solid var(--line); background: var(--surface-2); color: var(--text); font-size: 20px; line-height: 1; }
.dnav button:disabled { opacity: .3; cursor: default; }
.dnav h2 { min-width: 6.5em; text-align: center; }
.st.bad { color: var(--alert); font-weight: 600; }
.dose.missed { border-left-color: var(--alert); }
.dose.missed time { color: var(--alert); }
.dose.dedit { grid-template-columns: 58px 1fr; border-left-color: var(--lamp); }
.erow { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 10px; }
.inl { flex-direction: row; align-items: center; gap: 8px; font-size: 14px; }
.inl input { width: 130px; }
.tiny { padding: 0; font-size: 12px; }
.form-card h2 { margin-bottom: 12px; }
.ferr { margin: 0 0 12px; padding: 8px 12px; border-radius: 10px; background: rgba(240,96,90,.16); font-size: 14px; }
.f2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.f2 .span { grid-column: 1 / -1; }
label, .lbl { display: flex; flex-direction: column; gap: 5px; font-size: 13px; color: var(--muted); }
.lbl { margin: 14px 0 6px; }
input:not([type=checkbox]) { font: inherit; font-size: 16px; color: var(--text); background: var(--surface-2); border: 1px solid var(--line);
  border-radius: 10px; padding: 9px 11px; min-width: 0; color-scheme: dark; }
.seg { display: inline-flex; background: var(--surface-2); border-radius: 999px; padding: 3px; flex-wrap: wrap; }
.seg button { padding: 7px 14px; border-radius: 999px; font-size: 13px; color: var(--muted); border: 0; background: none; }
.seg button.sel { background: var(--lamp); color: #1b1406; font-weight: 600; }
.rec { margin-top: 2px; }
.every { display: flex; align-items: center; gap: 8px; margin: 12px 0 4px; font-size: 15px; }
.every input { width: 72px; text-align: center; }
.wdays { display: flex; gap: 6px; margin: 10px 0 0; }
.wdays button { width: 38px; height: 38px; border-radius: 50%; border: 1px solid var(--line); background: var(--surface-2); color: var(--muted); font-weight: 600; }
.wdays button.sel { background: var(--lamp-soft); border-color: var(--lamp); color: var(--text); }
.times { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.time { display: inline-flex; align-items: center; gap: 2px; }
.time input { width: 140px; }
.range { display: flex; flex-wrap: wrap; gap: 0 16px; align-items: flex-end; }
.range > label { margin-top: 14px; }
.range .lbl { margin-top: 14px; }
.toggle { display: flex; align-items: center; gap: 10px; margin: 16px 0 0; border: 0; background: none; color: var(--text); padding: 0; font-size: 14px; }
.sw { width: 34px; height: 20px; border-radius: 10px; background: var(--surface-2); position: relative; border: 1px solid var(--line); flex: none; }
.sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--muted); transition: transform .15s; }
.sw.on { background: var(--lamp); border-color: var(--lamp); }
.sw.on::after { transform: translateX(14px); background: #1b1406; }
.preview { margin: 16px 0 0; padding: 10px 12px; border-radius: 10px; background: var(--surface-2); font-size: 14px; }
.fbtns { display: flex; align-items: center; gap: 16px; margin-top: 14px; }
.recent summary { color: var(--muted); cursor: pointer; }
.recent ul { list-style: none; margin: 8px 0 0; padding: 0; }
.recent li { display: grid; grid-template-columns: 120px 1fr auto; gap: 8px; padding: 6px 0; font-size: 14px; }
.recent li + li { border-top: 1px solid var(--line); }
.recent time { color: var(--muted); }
.recent .ok { color: var(--presence); }
@media (max-width: 420px) {
  .dose { grid-template-columns: 50px 1fr; }
  .dose .acts { grid-column: 1 / -1; justify-content: flex-end; }
  .f2 { grid-template-columns: 1fr; }
}
`;

if (!customElements.get("workout-meds-card")) customElements.define("workout-meds-card", WorkoutMedsCard);
if (!window.customCards.some((c) => c.type === "workout-meds-card")) window.customCards.push({
  type: "workout-meds-card",
  name: "Medication card",
  description: "Medication and supplement reminders: today's doses, schedules and history.",
});

/* ======================================================================
 * workout-tracker-panel: the "Workout" page in the sidebar (integration).
 * Two tabs: Workout (logging) and Overview (charts, calendar, body), on a
 * side rail (bottom bar on phones), in the same look as the home dashboard.
 * ==================================================================== */
/* ==========================================================================
 * workout-food-card: meals with calories, protein, carbs, fat and fiber.
 *   type: custom:workout-food-card
 * A photo and/or a description goes to Home Assistant's AI Task (e.g. Gemini),
 * which lists the items with amounts; you check them before saving.
 * ======================================================================== */

const FOOD_KEYS = ["kcal", "protein", "carbs", "fat", "fiber"];
const FOOD_NAMES = { kcal: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat", fiber: "Fiber" };
const SLOT_NAMES = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };
const FOOD_PHOTOS = new Map();   // photo file name -> object URL (loaded with the login token)

function slotNow() {
  const h = new Date().getHours();
  return h >= 4 && h < 11 ? "breakfast" : h >= 11 && h < 15 ? "lunch" : h >= 17 && h < 22 ? "dinner" : "snack";
}

/** Shrink a photo on the phone before upload (max 1280 px, JPEG). */
async function shrinkPhoto(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
    return blob || file;
  } catch (e) {
    return file;     // the server checks it's a picture
  }
}

class WorkoutFoodCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._dayIdx = 0;
    this._form = null;      // meal being added or edited
    this._open = null;      // meal id shown with its items
    this._settings = false;
    this._msg = "";
    this._err = "";
    loadFont();
    this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
    this.shadowRoot.addEventListener("input", (e) => this._onInput(e));
    this.shadowRoot.addEventListener("change", (e) => this._onChange(e));
  }

  setConfig(c) { this._config = c || {}; }
  getCardSize() { return 8; }
  getGridOptions() { return { columns: "full" }; }

  connectedCallback() {
    this._onStore = () => this._update();
    WT.listeners.add(this._onStore);
  }

  disconnectedCallback() { WT.listeners.delete(this._onStore); }

  set hass(hass) {
    this._hass = hass;
    WT.ensure(hass);
    this._update();
  }

  _data() { return wtGet(this._hass, "food")?.attributes || null; }

  _update() {
    const st = wtGet(this._hass, "food");
    const act = wtGet(this._hass, "activity");
    const key = `${st?.last_updated || "-"}|${act?.state ?? "-"}|${WT.current()}|${WT_LANG.get()}`;
    if (key === this._key) return;
    if (this._prof !== undefined && this._prof !== WT.current()) {
      // another person: start fresh (a photo belongs to the person it was taken for)
      this._form = null;
      this._open = null;
      this._err = "";
      this._msg = "";
      this._dayIdx = 0;
    }
    this._prof = WT.current();
    this._key = key;
    this._render();
  }

  async _do(service, data, ok) {
    this._err = "";
    try {
      await wtCall(this._hass, service, data);
      this._msg = ok || "";
      this._render();
      return true;
    } catch (err) {
      this._err = String(err?.message || err);
      this._render();
      return false;
    }
  }

  // ---------------------------------------------------------------- photos
  _photoUrl(name) {
    if (!name) return null;
    if (FOOD_PHOTOS.has(name)) return FOOD_PHOTOS.get(name);
    FOOD_PHOTOS.set(name, null);
    const prof = WT.current() || "me";
    const url = `/api/workout_tracker/food_photo/${encodeURIComponent(prof)}/${name}`;
    const get = this._hass.fetchWithAuth ? this._hass.fetchWithAuth(url) : fetch(url);
    get.then((r) => (r.ok ? r.blob() : null)).then((b) => {
      if (!b) return;
      FOOD_PHOTOS.set(name, URL.createObjectURL(b));
      this._key = null;
      this._update();
    }).catch(() => {});
    return null;
  }

  async _upload(file) {
    const f = this._form;
    f.busy = L("Uploading the photo\u2026");
    f.preview = URL.createObjectURL(file);
    this._render();
    try {
      const blob = await shrinkPhoto(file);
      const prof = WT.profile ? `?profile=${encodeURIComponent(WT.profile)}` : "";
      const opts = { method: "POST", body: blob, headers: { "Content-Type": blob.type || "image/jpeg" } };
      const url = `/api/workout_tracker/food_photo${prof}`;
      const r = await (this._hass.fetchWithAuth ? this._hass.fetchWithAuth(url, opts) : fetch(url, opts));
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || r.statusText);
      f.photo = j.photo;
      FOOD_PHOTOS.set(j.photo, f.preview);
      f.busy = "";
      this._err = "";
    } catch (err) {
      f.busy = "";
      f.photo = null;
      f.preview = null;
      this._err = L("Couldn't upload the photo: {e}", { e: err.message || err });
    }
    this._render();
  }

  // ---------------------------------------------------------------- events
  _onChange(e) {
    const t = e.target;
    if (t.id === "f-photo" && t.files && t.files[0]) {
      this._upload(t.files[0]);
      t.value = "";
      return;
    }
    if (t.id === "fs-ai") this._do("workout_food_settings", { ai: t.value });
    this._onInput(e);
  }

  _onInput(e) {
    const t = e.target;
    const f = this._form;
    if (f && t.dataset.f) f[t.dataset.f] = t.value;
    if (f && t.dataset.i != null && t.dataset.k) {
      const it = f.items[Number(t.dataset.i)];
      if (!it) return;
      it[t.dataset.k] = t.dataset.k === "name" || t.dataset.k === "amount" ? t.value : t.value.replace(",", ".");
      const tot = this.shadowRoot.getElementById("f-total");
      if (tot) tot.innerHTML = this._totalLine(f.items);
    }
  }

  _onClick(e) {
    const b = e.target.closest("[data-a]");
    if (!b || b.disabled) return;
    const a = b.dataset.a;
    const f = this._form;
    const d = this._data() || {};
    switch (a) {
      case "day-prev": this._dayIdx = Math.min(13, this._dayIdx + 1); this._render(); break;
      case "day-next": this._dayIdx = Math.max(0, this._dayIdx - 1); this._render(); break;
      case "dismiss": this._msg = ""; this._err = ""; this._render(); break;
      case "add":
        this._form = { step: "input", slot: this._dayIdx ? "dinner" : slotNow(), description: "", title: "", items: [], photo: null, preview: null };
        this._err = "";
        this._wtScrollsItself = true;
        this._render();
        this._scrollToForm();
        break;
      case "photo-pick": this.shadowRoot.getElementById("f-photo")?.click(); break;
      case "photo-del": f.photo = null; f.preview = null; this._render(); break;
      case "slot": f.slot = b.dataset.v; this._render(); break;
      case "estimate": this._estimate(); break;
      case "manual":
        f.step = "items";
        if (!f.items.length) f.items = [{ name: f.description || "", amount: "", kcal: "", protein: "", carbs: "", fat: "", fiber: "" }];
        this._render();
        break;
      case "back": f.step = "input"; this._render(); break;
      case "item-add":
        f.items.push({ name: "", amount: "", kcal: "", protein: "", carbs: "", fat: "", fiber: "" });
        this._render();
        break;
      case "item-del": f.items.splice(Number(b.dataset.i), 1); this._render(); break;
      case "save": this._save(); break;
      case "cancel": this._form = null; this._err = ""; this._render(); break;
      case "open": this._open = this._open === Number(b.dataset.id) ? null : Number(b.dataset.id); this._render(); break;
      case "edit": {
        const m = this._mealById(Number(b.dataset.id));
        if (!m) return;
        this._form = { step: "items", meal_id: m.id, slot: m.slot, title: m.title, description: m.description,
          items: m.items.map((x) => ({ ...x })), photo: m.photo, preview: null, edit: true };
        this._wtScrollsItself = true;
        this._render();
        this._scrollToForm();
        break;
      }
      case "delete":
        if (confirm(L("Delete {m}?", { m: b.dataset.name }))) this._do("workout_food_delete", { meal_id: Number(b.dataset.id) }, L("Deleted."));
        break;
      case "repeat": {
        const r = (d.recent || [])[Number(b.dataset.i)];
        if (!r) return;
        this._form = { step: "items", slot: this._dayIdx ? r.slot : slotNow(), title: r.title, description: r.description || "",
          items: r.items.map((x) => ({ ...x })), photo: null, preview: null, source: "repeat" };
        this._wtScrollsItself = true;
        this._render();
        this._scrollToForm();
        break;
      }
      case "settings": this._settings = !this._settings; this._render(); break;
      case "targets-save": {
        const t = {};
        this.shadowRoot.querySelectorAll("[data-t]").forEach((i) => { t[i.dataset.t] = Number(i.value.replace(",", ".")) || null; });
        this._do("workout_food_settings", { targets: t }, L("Targets saved."));
        break;
      }
      case "comments": this._do("workout_food_settings", { comments: !d.comments }); break;
      default: break;
    }
  }

  _scrollToForm() {
    requestAnimationFrame(() => this.shadowRoot.querySelector(".fform")?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }

  _mealById(id) {
    for (const day of this._data()?.days || []) {
      const m = day.meals.find((x) => x.id === id);
      if (m) return m;
    }
    return null;
  }

  async _estimate() {
    const f = this._form;
    const desc = (this.shadowRoot.getElementById("f-desc")?.value || f.description || "").trim();
    f.description = desc;
    if (!f.photo && !desc) {
      this._err = L("Add a photo or write what you ate.");
      this._render();
      return;
    }
    f.busy = f.photo ? L("Looking at your meal\u2026") : L("Working it out\u2026");
    this._err = "";
    this._render();
    try {
      const msg = { type: "workout_tracker/food_estimate", description: desc };
      if (f.photo) msg.photo = f.photo;
      if (WT.profile) msg.profile = WT.profile;
      const r = await this._hass.callWS(msg);
      f.items = r.items.map((x) => ({ ...x }));
      f.title = f.title || r.title || "";
      f.note = r.note || "";
      f.source = f.photo ? "photo" : "text";
      f.step = "items";
    } catch (err) {
      this._err = L("The AI couldn't estimate it: {e}", { e: err.message || err.code || err });
    }
    f.busy = "";
    this._render();
  }

  async _save() {
    const f = this._form;
    this.shadowRoot.querySelectorAll("[data-f]").forEach((i) => { f[i.dataset.f] = i.value; });
    const items = f.items.filter((x) => String(x.name || "").trim()).map((x) => {
      const o = { name: String(x.name).trim(), amount: String(x.amount || "").trim() };
      for (const k of FOOD_KEYS) o[k] = Number(String(x[k] ?? "").replace(",", ".")) || 0;
      return o;
    });
    if (!items.length) {
      this._err = L("Add at least one item with a name.");
      this._render();
      return;
    }
    const days = this._data()?.days || [];
    const data = { items, title: f.title || "", description: f.description || "", slot: f.slot,
      source: f.source || "manual" };
    if (f.meal_id) data.meal_id = f.meal_id;
    else {
      if (f.photo) data.photo = f.photo;
      if (this._dayIdx && days[this._dayIdx]) data.day = days[this._dayIdx].day;
    }
    const ok = await this._do("workout_food_save", data, f.meal_id ? L("Saved.") : L("Meal saved."));
    if (ok) { this._form = null; this._render(); }
  }

  // ---------------------------------------------------------------- render
  _flash() {
    if (!this._msg && !this._err) return "";
    return `<div class="flash ${this._err ? "err" : ""}" role="status"><span>${esc(this._err || this._msg)}</span>
      <button class="x" data-a="dismiss" aria-label="${L("Dismiss")}">\u00d7</button></div>`;
  }

  _totalLine(items) {
    const t = Object.fromEntries(FOOD_KEYS.map((k) => [k, items.reduce((s, x) => s + (Number(String(x[k] ?? "").replace(",", ".")) || 0), 0)]));
    return `<b>${num(Math.round(t.kcal))} kcal</b> \u00b7 ${L("P")} ${num(Math.round(t.protein))} g \u00b7 ${L("C")} ${num(Math.round(t.carbs))} g \u00b7 ${L("F")} ${num(Math.round(t.fat))} g \u00b7 ${L("Fib")} ${num(Math.round(t.fiber))} g`;
  }

  _day(d) {
    const days = d.days || [];
    const idx = Math.min(this._dayIdx, days.length - 1);
    const view = days[idx] || { day: localISO(0), meals: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 } };
    const isToday = idx === 0;
    const label = isToday ? L("Today") : idx === 1 ? L("Yesterday") : fmtDayLong(view.day);
    const t = view.totals;
    const tg = d.targets || {};
    // calories ring
    const pct = tg.kcal ? Math.min(1, t.kcal / tg.kcal) : 0;
    const over = tg.kcal && t.kcal > tg.kcal;
    const R = 52, C = 2 * Math.PI * R;
    const ring = `<svg class="ring" viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="${R}" class="ring-bg"/>
        <circle cx="60" cy="60" r="${R}" class="ring-fg ${over ? "over" : ""}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" transform="rotate(-90 60 60)"/>
      </svg>`;
    const act = isToday ? wtGet(this._hass, "activity")?.attributes : null;
    const burned = act ? (act.watch_kcal ?? act.kcal?.total ?? null) : null;
    const left = tg.kcal ? Math.round(tg.kcal - t.kcal + (burned || 0)) : null;
    const bars = ["protein", "carbs", "fat", "fiber"].map((k) => {
      const v = t[k], g = tg[k];
      const p = g ? Math.min(100, (v / g) * 100) : 0;
      return `<div class="nbar ${k}">
        <div class="nb-top"><span>${L(FOOD_NAMES[k])}</span><b>${num(Math.round(v))}${g ? `<small> / ${num(g)} g</small>` : "<small> g</small>"}</b></div>
        <div class="nb-track"><i style="width:${g ? p : 0}%"></i></div></div>`;
    }).join("");
    const slots = Object.keys(SLOT_NAMES).map((s) => {
      const meals = view.meals.filter((m) => m.slot === s);
      if (!meals.length) return "";
      return `<h3>${L(SLOT_NAMES[s])} <span>${num(Math.round(meals.reduce((x, m) => x + m.kcal, 0)))} kcal</span></h3>
        <ul class="meals">${meals.map((m) => this._meal(m)).join("")}</ul>`;
    }).join("");
    return `<div class="thead">
        <div class="dnav"><button data-a="day-prev" ${idx >= days.length - 1 ? "disabled" : ""} aria-label="${L("Previous day")}">\u2039</button>
          <h2>${esc(label)}</h2>
          <button data-a="day-next" ${isToday ? "disabled" : ""} aria-label="${L("Next day")}">\u203a</button></div>
        <button class="btn solid" data-a="add">+ ${L("Meal")}</button></div>
      ${this._flash()}
      <div class="sum">
        <div class="ringbox">${ring}<div class="ring-txt"><b>${num(Math.round(t.kcal))}</b><span>${tg.kcal ? L("of {t} kcal", { t: num(tg.kcal) }) : "kcal"}</span></div></div>
        <div class="sum-side">
          ${left != null ? `<p class="left ${left < 0 ? "neg" : ""}"><b>${num(Math.abs(left))}</b> ${left < 0 ? L("kcal over") : L("kcal left")}</p>` : `<p class="hint small">${L("Set a calorie target in Settings to see what's left.")}</p>`}
          ${burned ? `<p class="hint small">${L("Includes {k} kcal burned by moving today.", { k: num(Math.round(burned)) })}</p>` : ""}
          <div class="nbars">${bars}</div>
        </div>
      </div>
      ${slots || `<p class="hint">${isToday ? L("Nothing logged yet today. Tap + Meal and take a photo.") : L("Nothing logged that day.")}</p>`}
      ${this._week(d)}`;
  }

  _meal(m) {
    const url = this._photoUrl(m.photo);
    const open = this._open === m.id;
    const time = (m.ts || "").slice(11, 16);
    return `<li class="meal ${open ? "open" : ""}">
      <button class="mrow" data-a="open" data-id="${m.id}" aria-expanded="${open}">
        ${m.photo ? `<span class="thumb">${url ? `<img src="${url}" alt="">` : ""}</span>` : `<span class="thumb none">\u{1F37D}</span>`}
        <span class="mtxt"><b>${esc(m.title)}</b><small>${esc(time)} \u00b7 ${L("P")} ${num(Math.round(m.protein))} \u00b7 ${L("C")} ${num(Math.round(m.carbs))} \u00b7 ${L("F")} ${num(Math.round(m.fat))} \u00b7 ${L("Fib")} ${num(Math.round(m.fiber))}</small>
          ${m.comment ? `<em>${esc(m.comment)}</em>` : ""}</span>
        <span class="mk">${num(Math.round(m.kcal))}<small>kcal</small></span>
      </button>
      ${open ? `<div class="mdet">
        ${url ? `<img class="big" src="${url}" alt="${esc(m.title)}">` : ""}
        ${m.description ? `<p class="hint small">\u201c${esc(m.description)}\u201d</p>` : ""}
        <table class="items"><tbody>${m.items.map((x) => `<tr><td>${esc(x.name)}${x.amount ? `<small>${esc(x.amount)}</small>` : ""}</td>
          <td>${num(Math.round(x.kcal))} kcal</td><td>${num(x.protein)} \u00b7 ${num(x.carbs)} \u00b7 ${num(x.fat)} \u00b7 ${num(x.fiber)}</td></tr>`).join("")}</tbody></table>
        <p class="hint small">${L("Grams of protein \u00b7 carbs \u00b7 fat \u00b7 fiber")}</p>
        <div class="erow"><button class="btn" data-a="edit" data-id="${m.id}">${L("Edit")}</button>
          <button class="link quiet" data-a="delete" data-id="${m.id}" data-name="${esc(m.title)}">${L("Delete")}</button></div>
      </div>` : ""}
    </li>`;
  }

  _week(d) {
    const days = (d.days || []).slice(0, 7).reverse();
    if (!days.some((x) => x.meals.length)) return "";
    const tg = d.targets?.kcal;
    const max = Math.max(tg || 0, ...days.map((x) => x.totals.kcal)) || 1;
    const bars = days.map((x) => {
      const h = Math.round((x.totals.kcal / max) * 100);
      const dd = pd(x.day);
      return `<li title="${esc(fmtDayLong(x.day))}: ${num(Math.round(x.totals.kcal))} kcal">
        <span class="wb"><i class="${tg && x.totals.kcal > tg ? "over" : ""}" style="height:${x.meals.length ? Math.max(3, h) : 0}%"></i></span>
        <small>${dow((dd.getDay() + 6) % 7)}</small></li>`;
    }).join("");
    const line = tg ? `<span class="tline" style="bottom:calc(18px + ${(tg / max) * 70}px)"></span>` : "";
    return `<div class="week">
      <h3>${L("Last 7 days")}${d.avg7 ? ` <span>${L("about {k} kcal and {p} g protein a day", { k: num(d.avg7.kcal), p: num(d.avg7.protein) })}</span>` : ""}</h3>
      <ol class="wbars">${bars}${line}</ol></div>`;
  }

  _formHtml() {
    const f = this._form;
    const seg = (v) => `<button class="${f.slot === v ? "sel" : ""}" data-a="slot" data-v="${v}">${L(SLOT_NAMES[v])}</button>`;
    const slotRow = `<div class="seg slots">${Object.keys(SLOT_NAMES).map(seg).join("")}</div>`;
    if (f.step === "input") {
      const prev = f.preview || this._photoUrl(f.photo);
      const ready = this._data()?.ai_ready;
      return `<div class="fform">
        <h2>${L("Add a meal")}</h2>
        ${slotRow}
        <input id="f-photo" type="file" accept="image/*" hidden>
        ${prev ? `<div class="pv"><img src="${prev}" alt=""><button class="x" data-a="photo-del" aria-label="${L("Remove photo")}">\u00d7</button></div>`
          : `<button class="photo-btn" data-a="photo-pick"><span>\u{1F4F7}</span>${L("Take or choose a photo")}</button>`}
        <label class="fl">${L("What's in it?")}
          <textarea id="f-desc" data-f="description" rows="2" placeholder="${L("e.g. 2 rotis, dal, rice cooked in ghee")}">${esc(f.description || "")}</textarea></label>
        <p class="hint small">${L("A few words help a lot: amounts, oil or butter, sauces. The AI can't see those well.")}</p>
        ${f.busy ? `<p class="busy"><i></i>${esc(f.busy)}</p>` : `<div class="erow">
          <button class="btn solid" data-a="estimate" ${ready ? "" : "disabled"}>${L("Estimate with AI")}</button>
          <button class="link" data-a="manual">${L("Enter it myself")}</button>
          <button class="link quiet" data-a="cancel">${L("Cancel")}</button></div>`}
        ${ready ? "" : `<p class="hint small">${L("No AI Task found in Home Assistant. Add one (e.g. Google Gemini) to estimate from photos.")}</p>`}
      </div>`;
    }
    const prev = f.preview || this._photoUrl(f.photo);
    const rows = f.items.map((x, i) => `<li class="irow">
        <div class="i-top"><input data-i="${i}" data-k="name" value="${esc(x.name)}" placeholder="${L("Food")}" aria-label="${L("Food")}">
          <input class="amt" data-i="${i}" data-k="amount" value="${esc(x.amount || "")}" placeholder="${L("Amount")}" aria-label="${L("Amount")}">
          <button class="x" data-a="item-del" data-i="${i}" aria-label="${L("Remove")}">\u00d7</button></div>
        <div class="i-nums">${FOOD_KEYS.map((k) => `<label><span>${k === "kcal" ? "kcal" : L(FOOD_NAMES[k])}</span>
          <input data-i="${i}" data-k="${k}" inputmode="decimal" value="${esc(num(x[k]))}" aria-label="${L(FOOD_NAMES[k])}"></label>`).join("")}</div>
      </li>`).join("");
    return `<div class="fform">
      <h2>${f.edit ? L("Edit meal") : L("Check and save")}</h2>
      ${prev ? `<img class="pvs" src="${prev}" alt="">` : ""}
      ${f.note ? `<p class="note">${esc(f.note)}</p>` : ""}
      ${f.source === "photo" || f.source === "text" ? `<p class="hint small">${L("AI estimates tend to be low. Check the amounts, especially oil, butter and sauces.")}</p>` : ""}
      <label class="fl">${L("Name")}<input data-f="title" value="${esc(f.title || "")}" placeholder="${L("e.g. Dal rice")}"></label>
      ${slotRow}
      <ul class="iedit">${rows}</ul>
      <button class="link" data-a="item-add">+ ${L("Add item")}</button>
      <p class="ftot" id="f-total">${this._totalLine(f.items)}</p>
      <div class="erow">
        <button class="btn solid" data-a="save">${L("Save")}</button>
        ${!f.edit && f.source !== "repeat" ? `<button class="link" data-a="back">${L("Back")}</button>` : ""}
        <button class="link quiet" data-a="cancel">${L("Cancel")}</button></div>
    </div>`;
  }

  _recent(d) {
    if (!(d.recent || []).length) return "";
    return `<h2>${L("Eat it again")}</h2>
      <ul class="recent">${d.recent.map((r, i) => `<li><span><b>${esc(r.title)}</b><small>${num(Math.round(r.kcal))} kcal</small></span>
        <button class="btn" data-a="repeat" data-i="${i}">${L("Add")}</button></li>`).join("")}</ul>`;
  }

  _settingsHtml(d) {
    const tg = d.targets || {};
    const ais = Object.keys(this._hass?.states || {}).filter((e) => e.startsWith("ai_task."));
    if (d.ai && !ais.includes(d.ai)) ais.unshift(d.ai);
    return `<button class="shead" data-a="settings" aria-expanded="${this._settings}"><h2>${L("Settings")}</h2><span>${this._settings ? "\u2212" : "+"}</span></button>
      ${this._settings ? `<div class="sbody">
        <p class="lbl">${L("Daily targets")}</p>
        <div class="tgrid">${FOOD_KEYS.map((k) => `<label><span>${L(FOOD_NAMES[k])}${k === "kcal" ? "" : " (g)"}</span>
          <input data-t="${k}" inputmode="decimal" value="${esc(num(tg[k] || ""))}" placeholder="\u2013"></label>`).join("")}</div>
        <button class="btn" data-a="targets-save">${L("Save targets")}</button>
        <label class="fl">${L("AI for photos")}<select id="fs-ai">
          <option value="" ${!d.ai ? "selected" : ""}>${d.ai_auto ? L("Automatic: {n}", { n: this._hass.states[d.ai_auto]?.attributes?.friendly_name || d.ai_auto }) : L("Home Assistant's preferred AI Task")}</option>
          ${ais.map((e) => `<option value="${esc(e)}" ${d.ai === e ? "selected" : ""}>${esc(this._hass.states[e]?.attributes?.friendly_name || e)}</option>`).join("")}
        </select></label>
        <p class="hint small">${L("Pick one that can look at pictures, like Google Gemini.")}</p>
        <button class="rest-sw" data-a="comments" role="switch" aria-checked="${!!d.comments}">
          <span><b>${L("Comments on meals")}</b><small>${L("A remark on your phone after each meal, in the house personality")}</small></span>
          <i class="sw ${d.comments ? "on" : ""}"></i></button>
        <p class="hint small">${L("Photos are deleted after {n} days; the numbers stay.", { n: d.photo_days || 90 })}</p>
      </div>` : ""}`;
  }

  _render() {
    if (!this._hass) return;
    const d = this._data();
    if (!d) {
      wtBody(this, CSS + FOOD_CSS).innerHTML = `<div class="wc"><div class="card"><p class="hint">${
        WT.integration(this._hass) ? L("Loading\u2026") : "Food tracking needs the Workout Tracker integration."}</p></div></div>`;
      return;
    }
    wtBody(this, CSS + FOOD_CSS).innerHTML = `<div class="wc"><div class="mcols">
      <div class="card">${this._day(d)}</div>
      <div class="mside">
        ${this._form ? `<div class="card">${this._formHtml()}</div>` : ""}
        ${(d.recent || []).length && !this._form ? `<div class="card">${this._recent(d)}</div>` : ""}
        <div class="card">${this._settingsHtml(d)}</div>
      </div>
    </div></div>`;
  }
}

const FOOD_CSS = `
.mcols { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
.mside { display: grid; gap: 16px; min-width: 0; }
@container (min-width: 880px) { .mcols { grid-template-columns: minmax(340px, 1.1fr) minmax(340px, 1fr); } }
.card { padding-bottom: 16px; }
.thead { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
h2 { margin: 0; font: 600 22px/1.2 var(--display); letter-spacing: -.01em; }
h3 { display: flex; justify-content: space-between; margin: 18px 0 8px; font-size: 13px; font-weight: 500; color: var(--muted); }
h3 span { font-weight: 400; }
.dnav { display: flex; align-items: center; gap: 6px; }
.dnav button { width: 34px; height: 34px; border-radius: 10px; border: 0; background: var(--surface-2); color: var(--text); font-size: 20px; }
.dnav button:disabled { opacity: .3; }
.btn { height: 38px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface-2); color: var(--text); font-weight: 600; white-space: nowrap; flex: none; }
.btn.solid { background: var(--lamp); border-color: var(--lamp); color: #1b1406; }
.btn:disabled { opacity: .45; }
.flash { display: flex; justify-content: space-between; gap: 10px; align-items: center; margin: 0 0 12px; padding: 10px 12px;
  border-radius: 12px; background: rgba(92,200,180,.14); font-size: 14px; }
.flash.err { background: rgba(240,96,90,.16); }
.x { border: 0; background: none; color: var(--muted); font-size: 20px; line-height: 1; padding: 0 4px; }
.hint.small, .small { font-size: 13px; }
.sum { display: grid; grid-template-columns: 132px 1fr; gap: 16px; align-items: center; }
.ringbox { position: relative; width: 132px; height: 132px; }
.ring { width: 100%; height: 100%; }
.ring-bg { fill: none; stroke: var(--surface-2); stroke-width: 11; }
.ring-fg { fill: none; stroke: var(--lamp); stroke-width: 11; stroke-linecap: round; transition: stroke-dashoffset .4s; }
.ring-fg.over { stroke: var(--guest, #f0605a); }
.ring-txt { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.ring-txt b { font: 600 30px/1 var(--display); letter-spacing: -.02em; }
.ring-txt span { font-size: 12px; color: var(--muted); margin-top: 4px; }
.sum-side { min-width: 0; }
.left { margin: 0 0 2px; font-size: 14px; color: var(--muted); }
.left b { font: 600 20px/1 var(--display); color: var(--presence); }
.left.neg b { color: var(--guest, #f0605a); }
.nbars { display: grid; gap: 8px; margin-top: 10px; }
.nb-top { display: flex; justify-content: space-between; font-size: 13px; color: var(--muted); margin-bottom: 3px; }
.nb-top b { color: var(--text); font-weight: 600; }
.nb-top small { color: var(--muted); font-weight: 400; }
.nb-track { height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden; }
.nb-track i { display: block; height: 100%; border-radius: 3px; background: var(--lamp); }
.nbar.protein .nb-track i { background: var(--presence); }
.nbar.carbs .nb-track i { background: #7aa7ff; }
.nbar.fat .nb-track i { background: #e39a5b; }
.nbar.fiber .nb-track i { background: #9bd27a; }
.meals { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.meal { border-radius: var(--r-md); background: var(--surface-2); overflow: hidden; }
.mrow { display: grid; grid-template-columns: 48px 1fr auto; gap: 12px; align-items: center; width: 100%; padding: 8px 12px 8px 8px;
  border: 0; background: none; color: var(--text); text-align: left; font: inherit; }
.thumb { width: 48px; height: 48px; border-radius: 10px; overflow: hidden; background: var(--surface); display: flex; align-items: center; justify-content: center; font-size: 22px; }
.thumb img { width: 100%; height: 100%; object-fit: cover; }
.mtxt { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mtxt b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mtxt small { color: var(--muted); font-size: 12px; }
.mtxt em { color: var(--lamp); font-size: 13px; font-style: normal; }
.mk { font: 600 18px/1 var(--display); text-align: right; }
.mk small { display: block; font: 400 11px var(--body, inherit); color: var(--muted); margin-top: 2px; }
.mdet { padding: 0 12px 12px; }
.mdet .big { width: 100%; max-height: 320px; object-fit: cover; border-radius: 12px; margin: 4px 0 8px; }
.items { width: 100%; border-collapse: collapse; font-size: 14px; }
.items td { padding: 6px 0; border-top: 1px solid var(--line); vertical-align: top; }
.items td:nth-child(2) { text-align: right; white-space: nowrap; padding-left: 8px; }
.items td:nth-child(3) { text-align: right; white-space: nowrap; color: var(--muted); padding-left: 10px; font-size: 13px; }
.items small { display: block; color: var(--muted); font-size: 12px; }
.erow { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 12px; }
.week { margin-top: 6px; }
.wbars { position: relative; list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; height: 88px; align-items: end; }
.wbars li { display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; justify-content: flex-end; }
.wb { width: 100%; max-width: 30px; height: 70px; display: flex; align-items: flex-end; }
.wb i { width: 100%; border-radius: 5px 5px 2px 2px; background: var(--lamp); opacity: .85; }
.wb i.over { background: var(--guest, #f0605a); }
.wbars small { font-size: 11px; color: var(--muted); }
.tline { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--muted); opacity: .6; pointer-events: none; }
.fform h2 { margin-bottom: 12px; }
.fform .fl + .seg { margin-top: 12px; }
.seg { display: flex; gap: 4px; padding: 3px; border-radius: 12px; background: var(--surface-2); margin: 0 0 12px; }
.seg button { flex: 1; height: 34px; border: 0; border-radius: 9px; background: none; color: var(--muted); font: inherit; font-size: 14px; }
.seg button.sel { background: var(--surface); color: var(--text); font-weight: 600; }
.photo-btn { width: 100%; height: 120px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  border: 1px dashed #3b4657; border-radius: var(--r-md); background: var(--surface-2); color: var(--text); font: inherit; font-size: 15px; }
.photo-btn span { font-size: 30px; }
.pv { position: relative; }
.pv img { width: 100%; max-height: 280px; object-fit: cover; border-radius: var(--r-md); display: block; }
.pv .x { position: absolute; top: 8px; right: 8px; width: 32px; height: 32px; border-radius: 50%; background: rgba(0,0,0,.55); color: #fff; }
.pvs { width: 100%; max-height: 160px; object-fit: cover; border-radius: 12px; margin-bottom: 10px; }
.fl { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; font-size: 13px; color: var(--muted); }
.fl textarea, .fl input, .fl select, .irow input, .tgrid input { font: inherit; font-size: 15px; color: var(--text); background: var(--surface-2);
  border: 1px solid var(--line); border-radius: 10px; padding: 9px 10px; min-width: 0; width: 100%; box-sizing: border-box; }
.fl textarea { resize: vertical; }
.busy { display: flex; align-items: center; gap: 10px; margin-top: 14px; color: var(--muted); }
.busy i { width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--line); border-top-color: var(--lamp); animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.note { margin: 0 0 6px; padding: 8px 10px; border-radius: 10px; background: var(--lamp-soft, rgba(242,181,68,.12)); font-size: 13px; }
.iedit { list-style: none; margin: 12px 0 6px; padding: 0; display: grid; gap: 10px; }
.irow { padding: 10px; border-radius: 12px; background: var(--surface-2); }
.irow input { background: var(--surface); }
.i-top { display: grid; grid-template-columns: 1fr auto; gap: 6px; align-items: center; }
.i-top .amt { grid-column: 1 / 2; grid-row: 2; font-size: 14px; color: var(--muted); }
.i-nums { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 6px; }
.i-nums label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--muted); min-width: 0; }
.i-nums input { padding: 7px 6px; text-align: center; }
.ftot { margin: 10px 0 0; font-size: 14px; color: var(--muted); }
.ftot b { color: var(--text); }
.recent { list-style: none; margin: 10px 0 0; padding: 0; }
.recent li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 0; }
.recent li + li { border-top: 1px solid var(--line); }
.recent span { display: flex; flex-direction: column; min-width: 0; }
.recent b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recent small { color: var(--muted); font-size: 12px; }
.shead { display: flex; justify-content: space-between; align-items: center; width: 100%; border: 0; background: none; color: var(--text); padding: 0; font: inherit; }
.shead span { font-size: 22px; color: var(--muted); }
.sbody { margin-top: 10px; }
.lbl { margin: 0 0 6px; font-size: 13px; color: var(--muted); }
.tgrid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 10px; }
.tgrid label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--muted); min-width: 0; }
.tgrid input { text-align: center; padding: 8px 4px; }
.rest-sw { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; text-align: left; margin-top: 14px;
  padding: 10px 12px; border-radius: var(--r-sm); border: 0; background: var(--surface-2); color: var(--text); font: inherit; }
.rest-sw span { display: flex; flex-direction: column; gap: 2px; }
.rest-sw b { font-weight: 500; font-size: 15px; }
.rest-sw small { color: var(--muted); font-size: 12px; }
.sw { flex: none; position: relative; width: 44px; height: 26px; border-radius: 13px; background: #3a4456; }
.sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; transition: transform .15s; }
.sw.on { background: var(--lamp); }
.sw.on::after { transform: translateX(18px); }
@container (max-width: 420px) {
  .sum { grid-template-columns: 112px 1fr; gap: 12px; }
  .ringbox { width: 112px; height: 112px; }
  .ring-txt b { font-size: 26px; }
}
`;

if (!customElements.get("workout-food-card")) customElements.define("workout-food-card", WorkoutFoodCard);
if (!window.customCards.some((c) => c.type === "workout-food-card")) window.customCards.push({
  type: "workout-food-card",
  name: "Workout food",
  description: "Meals from a photo and a description: calories, protein, carbs, fat and fiber.",
});

const PANEL_CSS = `
:host {
  --bg: #141a22; --surface: #1c2430; --surface-2: #232d3b; --line: #2a3442;
  --text: #e6eaf0; --muted: #8a96a8; --faint: #5d6878; --lamp: #f2b544;
  --display: "Space Grotesk", var(--ha-font-family-body, system-ui), sans-serif;
  --body: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, system-ui)), sans-serif;
  display: block; min-height: 100vh; background: var(--bg); color: var(--text); font-family: var(--body);
}
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
button:focus-visible, select:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }
ha-icon { --mdc-icon-size: 22px; display: inline-flex; }
.app { display: grid; grid-template-columns: 88px 1fr; min-height: 100vh; }
nav { display: flex; flex-direction: column; gap: 6px; padding: 18px 10px; border-right: 1px solid var(--line);
  position: sticky; top: 0; height: 100vh; }
nav button { display: grid; justify-items: center; gap: 4px; padding: 10px 4px; border-radius: 14px; color: var(--muted); font-size: 12px; }
nav button[aria-selected="true"] { background: var(--surface-2); color: var(--text); }
nav button[aria-selected="true"] ha-icon { color: var(--lamp); }
nav .logo { display: grid; place-items: center; height: 44px; margin-bottom: 8px; color: var(--lamp); }
nav .logo ha-icon { --mdc-icon-size: 28px; }
main { padding: 22px 32px 40px; min-width: 0; }
.top { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; min-height: 40px; }
.top #menu { margin-left: -8px; }
.top h1 { margin: 0; font: 600 22px/1.2 var(--display); letter-spacing: -.01em; }
.top .date { color: var(--muted); font-size: 14px; margin-left: 4px; }
.top .grow { flex: 1; }
.who select { font: inherit; font-size: 14px; color: var(--text); background-color: var(--surface); border: 1px solid var(--line);
  border-radius: 999px; padding: 8px 32px 8px 14px; appearance: none; cursor: pointer;
  background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%);
  background-position: calc(100% - 17px) 55%, calc(100% - 12px) 55%; background-size: 5px 5px; background-repeat: no-repeat; }
.who select option { color: #1d1f21; }
.page.workout { max-width: 1240px; }
.page.overview { max-width: 1240px; }
.page.meds { max-width: 1240px; }
.page.food { max-width: 1240px; }
[hidden] { display: none !important; }
.ver { margin: 28px 0 0; color: var(--faint); font-size: 12px; text-align: center; }
.ver { display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 6px 18px; }
.ver label { display: inline-flex; align-items: center; gap: 6px; }
.ver select { font: inherit; color: var(--muted); background: var(--surface-2); border: 1px solid var(--line); border-radius: 8px; padding: 3px 6px; }
@media (max-width: 760px) {
  .app { grid-template-columns: 1fr; }
  nav { position: fixed; bottom: 0; left: 0; right: 0; top: auto; height: auto; flex-direction: row; justify-content: space-around;
    padding: 6px 4px calc(6px + env(safe-area-inset-bottom)); border-right: 0; border-top: 1px solid var(--line); background: var(--bg); z-index: 5; }
  nav .logo { display: none; }
  nav button { flex: 1; font-size: 11px; padding: 6px 2px; }
  main { padding: 10px 14px 96px; }
  .top { margin-bottom: 12px; }
  .top .date { display: none; }
  .who select { max-width: 150px; text-overflow: ellipsis; }
}
`;

class WorkoutTrackerPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    let tab = "workout";
    try { tab = localStorage.getItem("workout-tracker-tab") || "workout"; } catch (e) { /* storage blocked */ }
    const fromUrl = new URLSearchParams(location.search).get("tab");   // e.g. a reminder opened /workout?tab=meds
    if (fromUrl) tab = fromUrl;
    this._tab = ["overview", "meds", "food"].includes(tab) ? tab : "workout";
  }

  set hass(hass) {
    this._hass = hass;
    WT_LANG.ha = hass?.locale?.language || hass?.language || WT_LANG.ha;
    this._build();
    WT.ensure(hass);
    if (this._lang !== WT_LANG.get()) this._relabel();
    this._renderWho();
    this._menu.hass = hass;
    this._workout.hass = hass;
    this._overview.hass = hass;
    this._meds.hass = hass;
    this._food.hass = hass;
  }

  set narrow(narrow) {
    this._narrow = narrow;
    if (this._menu) this._menu.narrow = narrow;
  }

  set panel(_p) { /* nothing to configure */ }

  _build() {
    if (this._built) return;
    this._built = true;
    this.shadowRoot.innerHTML = `<style>${PANEL_CSS}</style>
      <div class="app">
        <nav class="tabs" role="tablist" aria-label="${L("Workout tracker")}">
          <span class="logo" aria-hidden="true"><ha-icon icon="mdi:dumbbell"></ha-icon></span>
          <button role="tab" data-tab="workout"><ha-icon icon="mdi:weight-lifter"></ha-icon><span data-l="Workout">${L("Workout")}</span></button>
          <button role="tab" data-tab="overview"><ha-icon icon="mdi:chart-timeline-variant"></ha-icon><span data-l="Overview">${L("Overview")}</span></button>
          <button role="tab" data-tab="food"><ha-icon icon="mdi:food-apple"></ha-icon><span data-l="Food">${L("Food")}</span></button>
          <button role="tab" data-tab="meds"><ha-icon icon="mdi:pill"></ha-icon><span data-l="Meds">${L("Meds")}</span></button>
        </nav>
        <main>
          <header class="top">
            <span id="menu"></span>
            <h1 id="title">${L("Workout")}</h1><span class="date" id="date"></span>
            <span class="grow"></span>
            <span class="who" id="who"></span>
          </header>
          <div class="page workout" id="p-workout"></div>
          <div class="page overview" id="p-overview"></div>
          <div class="page food" id="p-food"></div>
          <div class="page meds" id="p-meds"></div>
          <footer class="ver"><span>Workout Tracker ${WT_VERSION}</span>
            <label><span data-l="Language">${L("Language")}</span> <select id="lang">
              <option value="auto">${esc(L("Automatic"))}</option><option value="en">English</option><option value="nl">Nederlands</option>
            </select></label></footer>
        </main>
      </div>`;
    this._menu = document.createElement("ha-menu-button");
    this._menu.narrow = this._narrow;
    this.shadowRoot.getElementById("menu").appendChild(this._menu);
    this._workout = document.createElement("workout-card");
    this._workout.setConfig({});
    this._overview = document.createElement("workout-overview-card");
    this._overview.setConfig({});
    this.shadowRoot.getElementById("p-workout").appendChild(this._workout);
    this.shadowRoot.getElementById("p-overview").appendChild(this._overview);
    this._meds = document.createElement("workout-meds-card");
    this._meds.setConfig({});
    this.shadowRoot.getElementById("p-meds").appendChild(this._meds);
    this._food = document.createElement("workout-food-card");
    this._food.setConfig({});
    this.shadowRoot.getElementById("p-food").appendChild(this._food);
    this.shadowRoot.querySelector(".tabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]");
      if (b) this._show(b.dataset.tab);
    });
    this.shadowRoot.getElementById("lang").addEventListener("change", (e) => {
      WT_LANG.set(e.target.value);
      this._relabel();
      WT.notify();
    });
    this.shadowRoot.getElementById("who").addEventListener("change", (e) => {
      if (e.target.id === "who-pick") WT.setProfile(e.target.value);
    });
    this._onStore = () => this._renderWho();
    WT.listeners.add(this._onStore);
    this._show(this._tab);
  }

  disconnectedCallback() {
    if (this._onStore) WT.listeners.delete(this._onStore);
  }

  connectedCallback() {
    if (this._onStore) WT.listeners.add(this._onStore);
  }

  /** Texts of the page frame in the current language (the cards redraw themselves). */
  _relabel() {
    this._lang = WT_LANG.get();
    const root = this.shadowRoot;
    root.querySelectorAll("[data-l]").forEach((e) => { e.textContent = L(e.dataset.l); });
    const pick = root.getElementById("lang");
    if (pick) {
      pick.value = WT_LANG.pick;
      pick.options[0].textContent = L("Automatic");
    }
    root.querySelector(".tabs")?.setAttribute("aria-label", L("Workout tracker"));
    if (this._tab) this._show(this._tab);
    this._renderWho();
  }

  /** Profile picker: only when more than one person can use the tracker. */
  _renderWho() {
    const host = this.shadowRoot.getElementById("who");
    const list = WT.profiles?.profiles || [];
    if (!host) return;
    if (list.length < 2) { host.innerHTML = ""; return; }
    const cur = WT.current();
    const me = WT.profiles.me;
    const key = list.map((p) => p.id).join() + cur + WT_LANG.get();
    if (host.dataset.key === key) return;
    host.dataset.key = key;
    const esc2 = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    host.innerHTML = `<select id="who-pick" aria-label="${L("Whose workouts")}">
      ${list.map((p) => `<option value="${esc2(p.id)}" ${p.id === cur ? "selected" : ""}>${esc2(p.name)}${p.id === me ? ` (${L("you")})` : ""}</option>`).join("")}
    </select>`;
  }

  _show(tab) {
    this._tab = tab;
    try { localStorage.setItem("workout-tracker-tab", tab); } catch (e) { /* storage blocked */ }
    this.shadowRoot.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    this.shadowRoot.getElementById("p-workout").hidden = tab !== "workout";
    this.shadowRoot.getElementById("p-overview").hidden = tab !== "overview";
    this.shadowRoot.getElementById("p-meds").hidden = tab !== "meds";
    this.shadowRoot.getElementById("p-food").hidden = tab !== "food";
    this.shadowRoot.getElementById("title").textContent = L({ overview: "Overview", meds: "Medication", food: "Food" }[tab] || "Workout");
    const d = new Date();
    this.shadowRoot.getElementById("date").textContent =
      `${dow((d.getDay() + 6) % 7)} ${d.getDate()} ${mon(d.getMonth())}`;
    window.scrollTo(0, 0);
  }
}

if (!customElements.get("workout-tracker-panel")) customElements.define("workout-tracker-panel", WorkoutTrackerPanel);
