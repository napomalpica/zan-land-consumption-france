/**
 * Contrôleur principal de l'Observatoire citoyen & technique du ZAN (Île-de-France).
 * 100 % en français — Mode Citoyen / Mode Expert, 4 vues guidées, simulateur temps réel,
 * import local Cerema/Cartofriches et fiche commune imprimable 1 page.
 */

import { DataService } from './dataService.js';
import { MapEngine } from './mapEngine.js';
import { initGlossary } from './glossary.js';
import {
  computeZanBudget,
  computeTangibleEquivalences,
  runAlternativeSimulator,
  formatFr,
  typologyLabel
} from './zanMetrics.js';
import {
  renderUsageChart,
  renderComparatorChart,
  renderAnnualTrajectoryChart
} from './charts.js';

const state = {
  mode: 'citoyen',        // 'citoyen' | 'expert'
  view: 'budget',         // 'change' | 'budget' | 'friches' | 'renaturer'
  selectedFeature: null,  // GeoJSON Feature (or null for regional IDF view)
  envContext: false,
  sim: {
    enaf: 0,
    friche: 0,
    renat: 0
  }
};

const dataService = new DataService();
let mapEngine = null;
let searchTimer = null;

function $(id) {
  return document.getElementById(id);
}

function getActiveProps() {
  return state.selectedFeature
    ? state.selectedFeature.properties
    : dataService.getRegionalSummary();
}

function getActiveRenatZones() {
  if (state.selectedFeature) {
    const pilot = dataService.getPilot(state.selectedFeature.properties.code_insee);
    return pilot ? (pilot.renaturation_demo_zones || []) : [];
  }
  return dataService.pilots.flatMap((p) => p.renaturation_demo_zones || []);
}

function updateSourceBanner() {
  const banner = $('source-banner');
  const txt = $('source-banner-text');
  if (!banner || !txt) return;

  const p = getActiveProps();
  if (p.isExternal) {
    banner.className = 'bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-[11.5px] text-amber-900 flex flex-wrap items-center justify-between gap-2';
    txt.innerHTML = `<strong>Commune hors jeu préchargé Île-de-France :</strong> contour officiel IGN chargé en direct. Importez un CSV Cerema en <em>Mode Expert</em> pour afficher ses indicateurs ENAF.`;
    return;
  }

  if (dataService.sourceStatus.type === 'imported') {
    banner.className = 'bg-emerald-50 border-b border-emerald-200 px-4 py-1.5 text-[11.5px] text-emerald-950 flex flex-wrap items-center justify-between gap-2';
    txt.innerHTML = `<strong>Données importées localement :</strong> ${dataService.sourceStatus.label}`;
    return;
  }

  if (state.view === 'renaturer') {
    banner.className = 'bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-[11.5px] text-amber-900 flex flex-wrap items-center justify-between gap-2';
    txt.innerHTML = `<strong>Transparence :</strong> indicateurs communaux officiels (Cerema / OCS GE) · les sites de désimperméabilisation affichés sur les 3 communes pilotes sont des <strong>exemples démonstratifs</strong>.`;
    return;
  }

  banner.className = 'bg-slate-100/90 border-b border-slate-200 px-4 py-1.5 text-[11.5px] text-slate-700 flex flex-wrap items-center justify-between gap-2';
  txt.innerHTML = `<strong>Sources officielles chargées :</strong> Cerema (consommation d'ENAF 2011–2021), OCS GE (2021) et Cartofriches (1 002 sites en Île-de-France) · IGN Géoplateforme.`;
}

function renderPilotButtons() {
  const container = $('pilot-buttons');
  if (!container) return;
  container.innerHTML = dataService.pilots.map((pilot) => {
    const active = state.selectedFeature?.properties?.code_insee === pilot.code_insee;
    return `<button type="button" data-pilot="${pilot.code_insee}"
      class="text-left rounded-xl border px-2.5 py-2 transition shadow-2xs ${active
        ? 'bg-[#0F766E] border-[#0F766E] text-white'
        : 'bg-white border-slate-300 hover:border-[#0F766E] hover:bg-[#F0FDFA] text-slate-900'}">
      <div class="text-xs font-bold leading-tight">${pilot.nom_commune}</div>
      <div class="text-[11px] font-medium mt-0.5 ${active ? 'text-teal-100' : 'text-slate-600'}">${pilot.profil.split(' ')[0]}</div>
    </button>`;
  }).join('');

  container.querySelectorAll('[data-pilot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const feat = dataService.getCommune(btn.dataset.pilot);
      if (feat) selectCommune(feat);
    });
  });
}

function updateViewTabs() {
  document.querySelectorAll('[data-view-tab]').forEach((btn) => {
    const isActive = btn.dataset.viewTab === state.view;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  ['change', 'budget', 'friches', 'renaturer'].forEach((v) => {
    const panel = $(`view-panel-${v}`);
    if (panel) panel.classList.toggle('hidden', v !== state.view);
  });

  mapEngine.setView(state.view, {
    selectedFeature: state.selectedFeature,
    friches: dataService.friches,
    renatZones: getActiveRenatZones()
  });
  updateSourceBanner();
}

function updateModeUI() {
  const isExpert = state.mode === 'expert';
  $('btn-mode-citoyen').className = !isExpert
    ? 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] text-white transition'
    : 'px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-700 hover:text-slate-950 transition';
  $('btn-mode-expert').className = isExpert
    ? 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F172A] text-white transition'
    : 'px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-700 hover:text-slate-950 transition';

  document.querySelectorAll('.expert-only').forEach((el) => {
    el.classList.toggle('hidden', !isExpert);
  });

  const chartsDetails = $('details-charts');
  const simDetails = $('details-simulator');
  if (chartsDetails) chartsDetails.open = isExpert;
  if (simDetails && isExpert) simDetails.open = true;

  if (isExpert) {
    renderExpertCharts();
  }
}

function renderExpertCharts() {
  const p = getActiveProps();
  const budget = computeZanBudget(p.conso_11_21_ha, p.typologie);
  renderAnnualTrajectoryChart('chart-annual', {
    annHab: p.ann_hab || [],
    annAct: p.ann_act || [],
    annTot: p.ann_tot || [],
    enveloppe2031Ha: p.isRegional ? p.budget_zan_21_31_ha : budget.enveloppe2031Ha
  });
}

function configureSimulatorRanges(enveloppeHa) {
  const maxSlider = Math.max(5, Math.min(120, Math.ceil(enveloppeHa * 1.6)));
  const step = maxSlider <= 10 ? 0.1 : (maxSlider <= 30 ? 0.5 : 1);

  ['sim-enaf', 'sim-friche', 'sim-renat'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.max = String(maxSlider);
    el.step = String(step);
    el.value = '0';
  });
  state.sim = { enaf: 0, friche: 0, renat: 0 };
  updateSimulator();
}

function updateSimulator() {
  const p = getActiveProps();
  const hasConso = p.conso_11_21_ha !== null && p.conso_11_21_ha !== undefined;
  const budget = computeZanBudget(p.conso_11_21_ha, p.typologie);
  const enveloppe = p.isRegional ? p.budget_zan_21_31_ha : (hasConso ? budget.enveloppe2031Ha : 0);
  const realisee = Number(p.conso_21_24_ha) || 0;

  $('sim-enaf-val').textContent = `${formatFr(state.sim.enaf, 1)} ha`;
  $('sim-friche-val').textContent = `${formatFr(state.sim.friche, 1)} ha`;
  $('sim-renat-val').textContent = `${formatFr(state.sim.renat, 1)} ha`;

  const res = runAlternativeSimulator({
    enveloppe2031Ha: enveloppe,
    consoRealiseeHa: realisee,
    construireEnafHa: state.sim.enaf,
    rehabiliterFricheHa: state.sim.friche,
    renaturerHa: state.sim.renat
  });

  $('sim-out-net').textContent = `${formatFr(res.bilanNetProjete, 2)} ha`;
  $('sim-out-marge').textContent = `${res.margeRestante >= 0 ? '+' : ''}${formatFr(res.margeRestante, 2)} ha`;
  $('sim-out-amenage').textContent = `${formatFr(res.surfaceTotaleAmenagee, 1)} ha`;
  $('sim-out-foot').textContent = `${formatFr(res.terrainsFootNet, 1)} terrains`;

  const badge = $('sim-status-badge');
  if (res.statut === 'depassement') {
    badge.className = 'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-[#E11D48] border border-rose-300';
  } else if (res.statut === 'vigilance') {
    badge.className = 'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-[#B45309] border border-amber-300';
  } else {
    badge.className = 'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-900 border border-emerald-300';
  }
  badge.textContent = res.statutLabel;

  // Live update of the countdown gauge bar with simulated projection
  const gaugeFill = $('gauge-fill');
  const pct = enveloppe > 0 ? Math.min(100, (res.bilanNetProjete / enveloppe) * 100) : 0;
  if (gaugeFill) {
    gaugeFill.style.width = `${pct}%`;
    gaugeFill.className = res.statut === 'depassement'
      ? 'h-full bg-[#E11D48] transition-all duration-200'
      : (res.statut === 'vigilance' ? 'h-full bg-[#D97706] transition-all duration-200' : 'h-full bg-[#0F766E] transition-all duration-200');
  }
  $('gauge-caption').textContent = res.bilanNetProjete > 0
    ? `Scénario simulé : ${formatFr(res.bilanNetProjete, 2)} ha nets sur ${formatFr(enveloppe, 2)} ha (${formatFr(res.ratioUtilisation, 0)} %)`
    : (p.conso_21_24_ha
      ? `Consommation importée 2021–2024 : ${formatFr(p.conso_21_24_ha, 2)} ha sur ${formatFr(enveloppe, 2)} ha`
      : `Marge 2021–2031 : ${formatFr(enveloppe, 2)} ha (testez un scénario dans le simulateur ci-dessous)`);
}

function renderFrichesList() {
  const container = $('friches-list');
  const summary = $('friches-summary');
  if (!container || !summary) return;

  const list = state.selectedFeature
    ? dataService.getFrichesForCommune(state.selectedFeature.properties.code_insee)
    : dataService.friches;

  const totalSurf = list.reduce((s, f) => s + (Number(f.properties.surface_ha) || 0), 0);
  const scope = state.selectedFeature ? state.selectedFeature.properties.nom_commune : 'Île-de-France';

  summary.innerHTML = `<strong>${formatFr(list.length, 0)} friches</strong> référencées dans <em>Cartofriches</em> (Cerema) sur <strong>${scope}</strong>` +
    (totalSurf > 0 ? ` — surface foncière renseignée : <strong>${formatFr(totalSurf, 1)} ha</strong>.` : '.');

  if (list.length === 0) {
    container.innerHTML = `<div class="p-3 text-xs text-slate-500">Aucune friche recensée dans Cartofriches sur cette commune. Cliquez sur une commune voisine ou réinitialisez la vue régionale.</div>`;
    return;
  }

  const topItems = [...list]
    .sort((a, b) => (Number(b.properties.surface_ha) || 0) - (Number(a.properties.surface_ha) || 0))
    .slice(0, 12);

  container.innerHTML = topItems.map((f) => {
    const p = f.properties;
    const [lon, lat] = f.geometry.coordinates;
    return `<button type="button" data-fly="${lat},${lon}" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 transition flex items-start justify-between gap-2">
      <div class="min-w-0">
        <div class="text-xs font-semibold text-slate-800 truncate">${p.nom}</div>
        <div class="text-[11px] text-slate-500 truncate">${p.type} · ${p.statut}</div>
      </div>
      <span class="text-[11px] font-semibold text-[#1B4332] shrink-0">${p.surface_ha ? `${formatFr(p.surface_ha, 2)} ha` : 'NC'}</span>
    </button>`;
  }).join('');

  container.querySelectorAll('[data-fly]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [lat, lon] = btn.dataset.fly.split(',').map(Number);
      mapEngine.map.flyTo([lat, lon], 16, { duration: 0.7 });
    });
  });
}

function renderRenaturationList() {
  const container = $('renat-list');
  if (!container) return;
  const zones = getActiveRenatZones();
  if (zones.length === 0) {
    container.innerHTML = `<div class="p-3 text-xs text-slate-500">Sélectionnez l'une des 3 communes pilotes (Saint-Denis, Gonesse ou Châteaufort) pour visualiser des exemples démonstratifs de zones à désimperméabiliser, ou activez ci-dessous la couche de vigilance environnementale.</div>`;
    return;
  }

  container.innerHTML = zones.map((z) => `
    <button type="button" data-fly="${z.coords[0]},${z.coords[1]}" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 transition">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-slate-800">${z.nom}</span>
        <span class="text-[11px] font-semibold text-teal-800 shrink-0">${formatFr(z.surface_ha, 1)} ha</span>
      </div>
      <div class="text-[11px] text-slate-500 mt-0.5">${z.type} — ${z.note}</div>
    </button>
  `).join('');

  container.querySelectorAll('[data-fly]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [lat, lon] = btn.dataset.fly.split(',').map(Number);
      mapEngine.map.flyTo([lat, lon], 16, { duration: 0.7 });
    });
  });
}

function renderDiagnostics() {
  const p = getActiveProps();
  const pilot = state.selectedFeature ? dataService.getPilot(p.code_insee) : null;
  const hasConso = p.conso_11_21_ha !== null && p.conso_11_21_ha !== undefined;
  const budget = computeZanBudget(p.conso_11_21_ha, p.typologie);
  const enveloppe = p.isRegional ? p.budget_zan_21_31_ha : (hasConso ? budget.enveloppe2031Ha : null);
  const equiv = computeTangibleEquivalences(p.conso_11_21_ha || 0, p.pop_2018 || 0);

  // Header of side panel
  $('territory-badge').textContent = p.isRegional
    ? 'Vue régionale · 1 266 communes'
    : `${typologyLabel(p.typologie)} · INSEE ${p.code_insee}`;
  $('territory-title').textContent = p.isRegional ? 'Île-de-France' : `${p.nom_commune} (${p.code_dep})`;
  $('territory-sub').textContent = p.isRegional
    ? 'Synthèse des 8 départements franciliens'
    : `${p.nom_dep} · ${formatFr(p.pop_2018, 0)} habitants`;
  $('btn-reset-commune').classList.toggle('hidden', p.isRegional);

  // EPCI Governance Card (real aggregation across all communes in the same EPCI)
  const epciCard = $('epci-card');
  const epciInfo = !p.isRegional && p.epci_nom ? dataService.getEpciSummary(p.epci_nom) : null;
  if (epciInfo) {
    epciCard.classList.remove('hidden');
    $('epci-name').textContent = `${epciInfo.epciNom} (${epciInfo.nbCommunes} communes)`;
    $('epci-stats').textContent = `Total EPCI 2011–2021 : ${formatFr(epciInfo.conso1121Ha, 1)} ha → plafond 2031 : ${formatFr(epciInfo.enveloppe2031Ha, 1)} ha`;
    $('btn-show-epci').onclick = () => {
      mapEngine.highlightEpci(epciInfo.features);
    };
  } else {
    epciCard.classList.add('hidden');
  }

  // Citizen 15-second sentence
  const summaryBox = $('citizen-summary-text');
  if (pilot) {
    summaryBox.textContent = pilot.resume_citoyen;
  } else if (p.isRegional) {
    summaryBox.textContent = `Entre 2011 et 2021, l'Île-de-France a consommé ${formatFr(p.conso_11_21_ha, 0)} ha de terres naturelles et agricoles. Pour respecter la loi ZAN (-50 %), le plafond indicatif 2021–2031 est de ${formatFr(enveloppe, 0)} ha.`;
  } else if (!hasConso) {
    summaryBox.textContent = `Contour communal officiel chargé (${formatFr(p.pop_2018, 0)} habitants). Importez un fichier CSV du Cerema en mode Expert pour calculer son budget sol ZAN 2031.`;
  } else {
    summaryBox.textContent = `Entre 2011 et 2021, ${p.nom_commune} a consommé ${formatFr(p.conso_11_21_ha, 2)} ha de terres naturelles ou agricoles (≈ ${formatFr(equiv.terrainsFoot, 1)} terrains de foot). Plafond indicatif 2021–2031 : ${formatFr(enveloppe, 2)} ha.`;
  }

  // Population vs. Land Consumption Insight (official Cerema/INSEE pop_var_13_18)
  const popBadge = $('pop-soil-badge');
  if (!p.isRegional && hasConso && p.pop_var_13_18 !== null && p.pop_var_13_18 !== undefined) {
    const pv = Number(p.pop_var_13_18);
    const conso = Number(p.conso_11_21_ha) || 0;
    popBadge.classList.remove('hidden');
    if (pv <= 0 && conso >= 5) {
      popBadge.className = 'rounded-lg px-2.5 py-2 text-xs font-semibold bg-amber-50 border border-amber-300 text-amber-950';
      popBadge.textContent = `Population en baisse (${formatFr(pv, 0)} hab. entre 2013 et 2018) malgré ${formatFr(conso, 1)} ha consommés : vigilance sur l'étalement urbain.`;
    } else if (pv > 0) {
      popBadge.className = 'rounded-lg px-2.5 py-2 text-xs font-semibold bg-slate-100 border border-slate-200 text-slate-800';
      popBadge.textContent = `Évolution démographique (2013–2018) : +${formatFr(pv, 0)} habitants sur la commune.`;
    } else {
      popBadge.className = 'rounded-lg px-2.5 py-2 text-xs font-semibold bg-slate-100 border border-slate-200 text-slate-800';
      popBadge.textContent = `Population stable / en légère baisse (${formatFr(pv, 0)} hab., 2013–2018) avec très faible consommation de terres.`;
    }
  } else {
    popBadge.classList.add('hidden');
  }

  // Live Géorisques Flood Risk lookup for the selected commune
  const geoBox = $('georisques-box');
  if (geoBox) {
    if (p.isRegional) {
      geoBox.className = 'rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-700';
      geoBox.innerHTML = 'Cliquez sur une commune pour consulter en direct son exposition aux risques d\'inondation (<strong>API officielle Géorisques</strong>).';
    } else {
      const targetCode = p.code_insee;
      geoBox.className = 'rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-600';
      geoBox.textContent = 'Vérification des risques d\'inondation en cours (API Géorisques)...';
      dataService.fetchGeorisquesFloodRisks(targetCode).then((risk) => {
        if (getActiveProps().code_insee !== targetCode) return;
        if (!risk.available) {
          geoBox.className = 'rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-600';
          geoBox.textContent = 'Service Géorisques momentanément indisponible.';
        } else if (risk.hasFlood) {
          geoBox.className = 'rounded-lg bg-amber-50 border border-amber-300 p-2.5 text-xs text-amber-950';
          geoBox.innerHTML = `<strong>Risque inondation / ruissellement recensé (Géorisques) :</strong> ${risk.floodLabels.join(' · ')}. Désimperméabiliser aide directement à absorber les pluies.`;
        } else {
          geoBox.className = 'rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-950';
          geoBox.innerHTML = `<strong>Géorisques :</strong> aucun aléa d'inondation majeur déclaré sur cette commune (${risk.totalRisks} risque(s) naturel(s) au total).`;
        }
      });
    }
  }

  // Rural guarantee notice (Loi 20 juillet 2023)
  const ruralBox = $('rural-guarantee-box');
  if (!p.isRegional && hasConso && budget.garantieRuraleApplicable) {
    ruralBox.classList.remove('hidden');
    ruralBox.innerHTML = `<strong>Garantie rurale applicable (Loi du 20 juillet 2023) :</strong> le calcul à -50 % donnerait ${formatFr(budget.brut50Ha, 2)} ha, mais la loi garantit au minimum <strong>1,00 ha</strong> pour les communes rurales dotées d'un document d'urbanisme.`;
  } else {
    ruralBox.classList.add('hidden');
  }

  // 3 Key KPIs
  $('kpi-ref').textContent = hasConso ? `${formatFr(p.conso_11_21_ha, 2)} ha` : 'Non chargé';
  $('kpi-budget').textContent = enveloppe !== null ? `${formatFr(enveloppe, 2)} ha` : 'Non chargé';
  $('kpi-budget-note').textContent = (!p.isRegional && budget.garantieRuraleApplicable)
    ? 'Inclut la garantie rurale (1 ha min.)'
    : 'Plafond -50 % vs. 2011–2021';
  $('kpi-artif').textContent = p.artif_ocsge_2021_pct !== null && p.artif_ocsge_2021_pct !== undefined
    ? `${formatFr(p.artif_ocsge_2021_pct, 1)} %`
    : 'NC';

  // Tangible equivalences
  $('eq-foot').textContent = hasConso ? `${formatFr(equiv.terrainsFoot, 1)}` : '—';
  $('eq-m2hab').textContent = hasConso && equiv.m2ParHabitant !== null ? `${formatFr(equiv.m2ParHabitant, 1)} m²` : '—';
  $('eq-rain').textContent = hasConso ? `${formatFr(equiv.eauPluie30mmM3, 0)} m³` : '—';

  // Charts
  renderUsageChart('chart-usage', {
    habitatHa: p.conso_hab_11_21_ha || 0,
    activiteHa: p.conso_act_11_21_ha || 0,
    mixteHa: p.conso_mix_11_21_ha || 0
  });

  // Fair comparator (Commune vs Department vs Same typology)
  const compWrap = $('comparator-card');
  if (!p.isRegional && hasConso) {
    compWrap.classList.remove('hidden');
    const depAvg = dataService.depAverages.get(p.code_dep) || { nom: p.nom_dep, moyenneHa: 0 };
    const typoAvg = dataService.typoAverages.get(p.typologie) || 0;
    renderComparatorChart('chart-comparator', {
      communeNom: p.nom_commune,
      communeHa: p.conso_11_21_ha,
      depNom: depAvg.nom,
      depMoyHa: depAvg.moyenneHa,
      typoCode: p.typologie,
      typoMoyHa: typoAvg
    });
  } else {
    compWrap.classList.add('hidden');
  }

  // Expert charts + lists + simulator + printable sheet
  if (state.mode === 'expert') {
    renderExpertCharts();
  }
  renderFrichesList();
  renderRenaturationList();
  configureSimulatorRanges(enveloppe || 5);
  populatePrintSheet(p, budget, equiv);
  renderPilotButtons();
  updateSourceBanner();
}

function populatePrintSheet(p, budget, equiv) {
  const sheet = $('print-sheet');
  if (!sheet) return;
  const enveloppe = p.isRegional ? p.budget_zan_21_31_ha : budget.enveloppe2031Ha;
  const frichesCount = state.selectedFeature
    ? dataService.getFrichesForCommune(p.code_insee).length
    : dataService.friches.length;

  sheet.innerHTML = `
    <div style="border-bottom: 2px solid #1B4332; padding-bottom: 10px; margin-bottom: 14px; display:flex; justify-content:space-between; align-items:flex-end;">
      <div>
        <div style="font-size: 9pt; text-transform: uppercase; letter-spacing: 0.08em; color: #1B4332; font-weight: 700;">Observatoire ZAN — Île-de-France</div>
        <h1 style="margin: 4px 0 2px 0; font-size: 18pt; color: #0F172A;">Fiche Territoire : ${p.nom_commune}${p.isRegional ? '' : ` (${p.code_dep})`}</h1>
        <div style="font-size: 9.5pt; color: #475569;">Code INSEE : ${p.code_insee} · ${p.nom_dep} · Typologie : ${typologyLabel(p.typologie)} · Population : ${formatFr(p.pop_2018, 0)} hab.</div>
      </div>
      <div style="font-size: 8.5pt; color: #64748B; text-align:right;">Édité le ${new Date().toLocaleDateString('fr-FR')}</div>
    </div>

    <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px;">
      <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#64748B;">Consommation ENAF 2011–2021</div>
        <div style="font-size:14pt; font-weight:700; margin-top:4px;">${formatFr(p.conso_11_21_ha, 2)} ha</div>
      </div>
      <div style="border:1px solid #1B4332; background:#E9F5EE; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#1B4332;">Enveloppe ZAN 2021–2031</div>
        <div style="font-size:14pt; font-weight:700; color:#1B4332; margin-top:4px;">${formatFr(enveloppe, 2)} ha</div>
      </div>
      <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#64748B;">Artificialisation (OCS GE 2021)</div>
        <div style="font-size:14pt; font-weight:700; margin-top:4px;">${formatFr(p.artif_ocsge_2021_pct, 1)} %</div>
      </div>
      <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#64748B;">Friches Cartofriches</div>
        <div style="font-size:14pt; font-weight:700; margin-top:4px;">${formatFr(frichesCount, 0)} sites</div>
      </div>
    </div>

    <h2 style="font-size:11.5pt; color:#1B4332; margin: 12px 0 6px;">1. Répartition par usage (2011–2021) et équivalences concrètes</h2>
    <table style="width:100%; border-collapse:collapse; font-size:9.5pt; margin-bottom:14px;">
      <tr style="background:#F8FAFC;">
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Logement (Habitat)</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Zones d'activités</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Mixte / Autre</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Équivalent FIFA</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">m² / habitant</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Pluie 30 mm non infiltrée*</th>
      </tr>
      <tr>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.conso_hab_11_21_ha, 2)} ha</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.conso_act_11_21_ha, 2)} ha</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.conso_mix_11_21_ha, 2)} ha</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(equiv.terrainsFoot, 1)} terrains</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${equiv.m2ParHabitant !== null ? `${formatFr(equiv.m2ParHabitant, 1)} m²` : '—'}</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(equiv.eauPluie30mmM3, 0)} m³</td>
      </tr>
    </table>

    <h2 style="font-size:11.5pt; color:#1B4332; margin: 12px 0 6px;">2. Cadre réglementaire et distinctions méthodologiques</h2>
    <ul style="margin:0 0 12px 18px; font-size:9.5pt; color:#334155;">
      <li><strong>Période 2021–2031 (consommation d'ENAF) :</strong> suivi par les Fichiers fonciers (Cerema / DGFiP). Objectif de réduction de 50 % par rapport à 2011–2021 (Loi Climat et Résilience n° 2021-1104 du 22 août 2021).</li>
      <li><strong>Garantie rurale (Loi n° 2023-630 du 20 juillet 2023) :</strong> ${!p.isRegional && budget.garantieRuraleApplicable ? 'Applicable (plancher de 1,00 ha minimum retenu à la place du calcul brut -50 %).' : 'Non déclenchée pour ce territoire.'}</li>
      <li><strong>Horizon 2050 (artificialisation nette) :</strong> suivi en solde net via l'OCS GE (IGN) ; toute artificialisation devra être compensée par une renaturation équivalente.</li>
    </ul>

    <div style="font-size:8.5pt; color:#64748B; border-top:1px solid #CBD5E1; padding-top:8px;">
      * Estimation pédagogique du volume d'eau non infiltré pour une pluie intense de 30 mm sous hypothèse d'imperméabilisation totale (1 ha ≈ 300 m³).<br>
      <strong>Sources :</strong> ${dataService.sourceStatus.label} · Contours administratifs IGN (geo.api.gouv.fr).
    </div>
  `;
}

function selectCommune(feature) {
  state.selectedFeature = feature;
  mapEngine.focusCommune(feature, state.view === 'change' || state.view === 'renaturer');
  if (state.view === 'friches') {
    mapEngine.renderFriches(dataService.friches, feature.properties.code_insee);
  }
  if (state.view === 'renaturer') {
    mapEngine.renderRenaturationZones(getActiveRenatZones());
  }
  renderDiagnostics();
}

function resetCommune() {
  state.selectedFeature = null;
  $('search-input').value = '';
  mapEngine.focusCommune(null);
  if (state.view === 'friches') {
    mapEngine.renderFriches(dataService.friches, null);
  }
  if (state.view === 'renaturer') {
    mapEngine.renderRenaturationZones(getActiveRenatZones());
  }
  renderDiagnostics();
}

function bindSearch() {
  const input = $('search-input');
  const resultsEl = $('search-results');

  const closeResults = () => resultsEl.classList.add('hidden');

  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (q.length < 2) {
      closeResults();
      return;
    }

    const localMatches = dataService.searchLocalCommunes(q, 6);
    renderSearchDropdown(localMatches, []);

    searchTimer = setTimeout(async () => {
      const banMatches = await dataService.searchFrenchAddressApi(q, 5);
      // Avoid duplicates already present in local Île-de-France matches
      const localCodes = new Set(localMatches.map((m) => m.code_insee));
      const extraBan = banMatches.filter((m) => !localCodes.has(m.code_insee));
      renderSearchDropdown(localMatches, extraBan);
    }, 240);
  });

  function renderSearchDropdown(localList, banList) {
    const items = [...localList, ...banList];
    if (items.length === 0) {
      closeResults();
      return;
    }

    resultsEl.innerHTML = items.map((item, idx) => `
      <button type="button" data-idx="${idx}" class="w-full text-left px-3 py-2 hover:bg-slate-50 border-b border-slate-100 last:border-0 flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-slate-900 truncate">${item.label}</div>
          <div class="text-[11px] text-slate-500 truncate">${item.sublabel}</div>
        </div>
        <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${item.source === 'idf' ? 'bg-emerald-50 text-[#1B4332]' : 'bg-slate-100 text-slate-600'}">
          ${item.source === 'idf' ? 'Île-de-France' : 'France'}
        </span>
      </button>
    `).join('');

    resultsEl.classList.remove('hidden');

    resultsEl.querySelectorAll('[data-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const chosen = items[Number(btn.dataset.idx)];
        input.value = chosen.label;
        closeResults();

        if (chosen.feature) {
          selectCommune(chosen.feature);
          return;
        }
        if (chosen.code_insee) {
          const localFeat = dataService.getCommune(chosen.code_insee);
          if (localFeat) {
            selectCommune(localFeat);
            if (chosen.coords) mapEngine.map.setView(chosen.coords, 15);
            return;
          }
          const extFeat = await dataService.fetchExternalCommune(chosen.code_insee);
          if (extFeat) {
            selectCommune(extFeat);
            return;
          }
        }
        if (chosen.coords) {
          mapEngine.map.setView(chosen.coords, 15);
        }
      });
    });
  }

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !resultsEl.contains(e.target)) {
      closeResults();
    }
  });
}

function downloadBlob(content, fileName, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function bindEvents() {
  // Mode Citoyen / Expert
  $('btn-mode-citoyen').addEventListener('click', () => {
    state.mode = 'citoyen';
    updateModeUI();
  });
  $('btn-mode-expert').addEventListener('click', () => {
    state.mode = 'expert';
    updateModeUI();
  });

  // 4 Thematic View Tabs
  document.querySelectorAll('[data-view-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.viewTab;
      updateViewTabs();
    });
  });

  // Historical IGN orthophoto selector
  $('hist-period-select').addEventListener('change', (e) => {
    const period = e.target.value;
    $('swipe-pill-left').textContent = `Avant · IGN ${period}`;
    mapEngine.setHistoricalPeriod(period);
  });

  // Environmental context toggle
  $('toggle-env-context').addEventListener('change', (e) => {
    state.envContext = e.target.checked;
    mapEngine.setEnvironmentalContext(state.envContext);
  });

  // Reset to regional view
  $('btn-reset-commune').addEventListener('click', resetCommune);

  // Simulator sliders
  ['enaf', 'friche', 'renat'].forEach((key) => {
    $(`sim-${key}`).addEventListener('input', (e) => {
      state.sim[key] = parseFloat(e.target.value) || 0;
      updateSimulator();
    });
  });
  $('btn-sim-reset').addEventListener('click', () => {
    state.sim = { enaf: 0, friche: 0, renat: 0 };
    ['sim-enaf', 'sim-friche', 'sim-renat'].forEach((id) => { $(id).value = '0'; });
    updateSimulator();
  });

  // Mobile bottom sheet toggle
  $('mobile-sheet-toggle').addEventListener('click', () => {
    const panel = $('side-panel');
    const isOpen = panel.classList.toggle('sheet-open');
    $('mobile-sheet-label').textContent = isOpen ? 'Réduire le panneau' : 'Ouvrir le diagnostic';
  });

  // Expert exports
  $('btn-export-csv').addEventListener('click', () => {
    const csv = dataService.exportCommunesCsv(state.selectedFeature);
    const name = state.selectedFeature
      ? `zan_${state.selectedFeature.properties.code_insee}.csv`
      : 'zan_ile_de_france_communes.csv';
    downloadBlob(csv, name, 'text/csv;charset=utf-8;');
  });

  $('btn-export-geojson').addEventListener('click', () => {
    const gj = dataService.exportGeoJson(state.selectedFeature);
    const name = state.selectedFeature
      ? `zan_${state.selectedFeature.properties.code_insee}.geojson`
      : 'zan_ile_de_france_communes.geojson';
    downloadBlob(gj, name, 'application/geo+json;charset=utf-8;');
  });

  $('btn-print-fiche').addEventListener('click', () => {
    window.print();
  });

  // Expert local file import (Cerema CSV or Cartofriches GeoJSON)
  $('input-import-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    const feedback = $('import-feedback');
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.csv')) {
        const count = dataService.importCeremaCsvText(text, file.name);
        mapEngine.loadCommunes(dataService.communes);
        if (state.selectedFeature) {
          const refreshed = dataService.getCommune(state.selectedFeature.properties.code_insee);
          if (refreshed) state.selectedFeature = refreshed;
        }
        renderDiagnostics();
        feedback.className = 'text-[11px] text-emerald-700 mt-1.5';
        feedback.textContent = `Import réussi : ${count} communes mises à jour depuis ${file.name}.`;
      } else if (file.name.toLowerCase().endsWith('.geojson') || file.name.toLowerCase().endsWith('.json')) {
        const count = dataService.importFrichesGeoJsonText(text, file.name);
        if (state.view === 'friches') {
          mapEngine.renderFriches(dataService.friches, state.selectedFeature?.properties?.code_insee || null);
        }
        renderDiagnostics();
        feedback.className = 'text-[11px] text-emerald-700 mt-1.5';
        feedback.textContent = `Import réussi : ${count} friches chargées depuis ${file.name}.`;
      } else {
        throw new Error('Format non pris en charge (utilisez .csv ou .geojson).');
      }
    } catch (err) {
      feedback.className = 'text-[11px] text-red-600 mt-1.5';
      feedback.textContent = `Erreur d'import : ${err.message}`;
    } finally {
      e.target.value = '';
    }
  });
}

async function bootstrap() {
  initGlossary(document);
  mapEngine = new MapEngine('map', {
    onSelectCommune: (feat) => selectCommune(feat)
  });

  bindSearch();
  bindEvents();

  try {
    await dataService.init();
    mapEngine.loadCommunes(dataService.communes);
    renderDiagnostics();
    updateViewTabs();
    updateModeUI();
    $('map-loader').classList.add('hidden');
  } catch (err) {
    $('map-loader').innerHTML = `<div class="text-sm text-red-700 bg-white px-4 py-3 rounded-lg border border-red-200 shadow-xs">Erreur de chargement des données : ${err.message}</div>`;
  }
}

bootstrap();
