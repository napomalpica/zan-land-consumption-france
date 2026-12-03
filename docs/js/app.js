/**
 * Contrôleur principal de l'Observatoire ZAN (Île-de-France).
 * - 2 échelles : Par commune (1 266) OU Par intercommunalité — EPCI (52, filtrables par type)
 * - 4 indicateurs cartographiques : ha consommés, m²/hab, % imperméabilisé, % artificialisé
 * - Top 10 cliquable, comparateur 1 contre 1 (A vs B), lien partageable (URL)
 * - 4 vues guidées, simulateur temps réel, Mode Simple / Expert, import local & fiche PDF 1 page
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

const METRIC_META = {
  conso_11_21_ha: { label: 'Hectares consommés (2011–2021)', unit: 'ha', dec: 1 },
  m2_par_hab: { label: 'm² consommés / habitant', unit: 'm²/hab.', dec: 1 },
  imper_2021_pct: { label: 'Sol imperméabilisé (2021)', unit: '%', dec: 1 },
  artif_ocsge_2021_pct: { label: 'Sol artificialisé (OCS GE 2021)', unit: '%', dec: 1 }
};

const state = {
  scale: 'commune',          // 'commune' | 'epci'
  mapMetric: 'conso_11_21_ha',
  epciType: 'ALL',
  mode: 'citoyen',           // 'citoyen' | 'expert'
  view: 'budget',            // 'change' | 'budget' | 'friches' | 'renaturer'
  selectedFeature: null,     // GeoJSON Feature (commune)
  selectedEpciFeature: null, // GeoJSON Feature (EPCI)
  envContext: false,
  sim: { enaf: 0, friche: 0, renat: 0 }
};

const dataService = new DataService();
let mapEngine = null;
let searchTimer = null;

function $(id) {
  return document.getElementById(id);
}

function getActiveFeature() {
  return state.scale === 'epci' ? state.selectedEpciFeature : state.selectedFeature;
}

function getActiveProps() {
  if (state.scale === 'epci' && state.selectedEpciFeature) {
    const p = state.selectedEpciFeature.properties;
    return {
      ...p,
      isEpci: true,
      isRegional: false,
      code_insee: p.epci_nom,
      nom_commune: p.epci_nom,
      nom_dep: `Département(s) ${p.deps}`,
      typologie: 'periurbaine'
    };
  }
  if (state.scale === 'commune' && state.selectedFeature) {
    return { ...state.selectedFeature.properties, isEpci: false, isRegional: false };
  }
  return { ...dataService.getRegionalSummary(), isEpci: false };
}

function getActiveFriches() {
  if (state.scale === 'epci' && state.selectedEpciFeature) {
    return dataService.getFrichesForEpci(state.selectedEpciFeature.properties.epci_nom);
  }
  if (state.scale === 'commune' && state.selectedFeature) {
    return dataService.getFrichesForCommune(state.selectedFeature.properties.code_insee);
  }
  return dataService.friches;
}

function getActiveRenatZones() {
  if (state.scale === 'commune' && state.selectedFeature) {
    const pilot = dataService.getPilot(state.selectedFeature.properties.code_insee);
    return pilot ? (pilot.renaturation_demo_zones || []) : [];
  }
  return dataService.pilots.flatMap((p) => p.renaturation_demo_zones || []);
}

function buildShareUrl() {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('scale', state.scale);
  if (state.mapMetric !== 'conso_11_21_ha') {
    url.searchParams.set('metric', state.mapMetric);
  }
  if (state.scale === 'epci' && state.selectedEpciFeature) {
    url.searchParams.set('epci', state.selectedEpciFeature.properties.epci_nom);
  } else if (state.scale === 'commune' && state.selectedFeature) {
    url.searchParams.set('code', state.selectedFeature.properties.code_insee);
  }
  return url.toString();
}

function syncUrl() {
  try {
    window.history.replaceState({}, '', buildShareUrl());
  } catch {
    // Ignore history errors in restricted origins
  }
}

function updateSourceBanner() {
  const banner = $('source-banner');
  const txt = $('source-banner-text');
  if (!banner || !txt) return;

  const p = getActiveProps();
  if (p.isExternal) {
    banner.className = 'bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 shrink-0';
    txt.innerHTML = `<strong>Commune hors Île-de-France :</strong> contour officiel IGN chargé en direct. Importez un CSV Cerema en mode <em>Expert</em> pour ses chiffres ENAF.`;
    return;
  }

  if (dataService.sourceStatus.type === 'imported') {
    banner.className = 'bg-emerald-50 border-b border-emerald-200 px-4 py-1.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2 shrink-0';
    txt.innerHTML = `<strong>Données importées localement :</strong> ${dataService.sourceStatus.label}`;
    return;
  }

  if (state.view === 'renaturer') {
    banner.className = 'bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 shrink-0';
    txt.innerHTML = `<strong>Transparence :</strong> chiffres Cerema / OCS GE / Imperméabilisation officiels · zones vertes de désimperméabilisation = <strong>exemples démonstratifs</strong>.`;
    return;
  }

  banner.className = 'bg-slate-100 border-b border-slate-200 px-4 py-1.5 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2 shrink-0';
  txt.innerHTML = `<strong>Sources officielles :</strong> Cerema (2011–2021), OCS GE &amp; Imperméabilisation (2021), Cartofriches (1 002 sites) · IGN Géoplateforme.`;
}

function populateEpciDropdown() {
  const select = $('epci-item-select');
  if (!select) return;
  const list = dataService.getEpcisByType(state.epciType);
  const currentVal = state.selectedEpciFeature?.properties?.epci_nom || '';
  select.innerHTML = `<option value="">— Tous les EPCI affichés (${list.length}) —</option>` +
    list.map((f) => {
      const p = f.properties;
      const sel = p.epci_nom === currentVal ? 'selected' : '';
      return `<option value="${p.epci_nom.replace(/"/g, '&quot;')}" ${sel}>${p.epci_nom} (${p.nb_communes} com.)</option>`;
    }).join('');
}

function renderTop10() {
  const summary = $('top10-summary');
  const container = $('top10-list');
  if (!summary || !container) return;

  const isEpci = state.scale === 'epci';
  const metric = state.mapMetric;
  const meta = METRIC_META[metric] || METRIC_META.conso_11_21_ha;
  const pool = isEpci ? dataService.getEpcisByType(state.epciType) : dataService.communes;

  summary.textContent = `Top 10 ${isEpci ? 'EPCI' : 'communes'} — ${meta.label}`;

  const top10 = [...pool]
    .filter((f) => f.properties[metric] !== null && f.properties[metric] !== undefined)
    .sort((a, b) => (Number(b.properties[metric]) || 0) - (Number(a.properties[metric]) || 0))
    .slice(0, 10);

  container.innerHTML = top10.map((f, idx) => {
    const p = f.properties;
    const key = isEpci ? p.epci_nom : p.code_insee;
    const label = isEpci ? p.epci_nom : `${p.nom_commune} (${p.code_dep})`;
    const val = `${formatFr(p[metric], meta.dec)} ${meta.unit}`;
    return `<button type="button" data-top-key="${key.replace(/"/g, '&quot;')}" class="w-full px-3 py-2 text-left hover:bg-slate-50 transition flex items-center justify-between gap-2">
      <span class="text-xs font-medium text-slate-900 truncate"><strong>${idx + 1}.</strong> ${label}</span>
      <span class="text-xs font-bold text-[#0F766E] shrink-0">${val}</span>
    </button>`;
  }).join('');

  container.querySelectorAll('[data-top-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.topKey;
      if (isEpci) {
        const feat = dataService.getEpciFeature(key);
        if (feat) selectEpci(feat);
      } else {
        const feat = dataService.getCommune(key);
        if (feat) selectCommune(feat);
      }
    });
  });
}

function populateCompareSelects() {
  const selA = $('compare-a');
  const selB = $('compare-b');
  if (!selA || !selB) return;

  const isEpci = state.scale === 'epci';
  const items = isEpci
    ? dataService.epcis.map((f) => ({ id: f.properties.epci_nom, label: f.properties.epci_nom }))
    : [...dataService.communes]
        .sort((a, b) => (a.properties.nom_commune || '').localeCompare(b.properties.nom_commune || '', 'fr'))
        .map((f) => ({ id: f.properties.code_insee, label: `${f.properties.nom_commune} (${f.properties.code_dep})` }));

  const defaultA = isEpci
    ? (state.selectedEpciFeature?.properties?.epci_nom || 'CA Roissy Pays de France')
    : (state.selectedFeature?.properties?.code_insee || '95277');
  const defaultB = isEpci
    ? (defaultA === 'Métropole du Grand Paris' ? 'CA Versailles Grand Parc (C.A.V.G.P.)' : 'Métropole du Grand Paris')
    : (defaultA === '93066' ? '78143' : '93066');

  const optionsHtml = items.map((it) => `<option value="${it.id.replace(/"/g, '&quot;')}">${it.label}</option>`).join('');
  selA.innerHTML = optionsHtml;
  selB.innerHTML = optionsHtml;
  selA.value = defaultA;
  selB.value = defaultB;

  renderCompareTable();
}

function renderCompareTable() {
  const wrap = $('compare-table-wrap');
  const selA = $('compare-a');
  const selB = $('compare-b');
  if (!wrap || !selA || !selB) return;

  const isEpci = state.scale === 'epci';
  const featA = isEpci ? dataService.getEpciFeature(selA.value) : dataService.getCommune(selA.value);
  const featB = isEpci ? dataService.getEpciFeature(selB.value) : dataService.getCommune(selB.value);
  if (!featA || !featB) return;

  const a = featA.properties;
  const b = featB.properties;
  const nameA = isEpci ? a.epci_nom : `${a.nom_commune} (${a.code_dep})`;
  const nameB = isEpci ? b.epci_nom : `${b.nom_commune} (${b.code_dep})`;

  const budA = isEpci ? a.budget_zan_21_31_ha : computeZanBudget(a.conso_11_21_ha, a.typologie).enveloppe2031Ha;
  const budB = isEpci ? b.budget_zan_21_31_ha : computeZanBudget(b.conso_11_21_ha, b.typologie).enveloppe2031Ha;

  const rows = [
    ['Population (2018)', formatFr(a.pop_2018, 0), formatFr(b.pop_2018, 0)],
    ['Consommé 2011–2021', `${formatFr(a.conso_11_21_ha, 1)} ha`, `${formatFr(b.conso_11_21_ha, 1)} ha`],
    ['Plafond 2021–2031', `${formatFr(budA, 1)} ha`, `${formatFr(budB, 1)} ha`],
    ['m² / habitant', `${formatFr(a.m2_par_hab, 1)} m²`, `${formatFr(b.m2_par_hab, 1)} m²`],
    ['Sol imperméabilisé', `${formatFr(a.imper_2021_pct, 1)} %`, `${formatFr(b.imper_2021_pct, 1)} %`],
    ['Sol artificialisé', `${formatFr(a.artif_ocsge_2021_pct, 1)} %`, `${formatFr(b.artif_ocsge_2021_pct, 1)} %`]
  ];

  wrap.innerHTML = `
    <table class="w-full text-[11.5px] border-collapse">
      <thead>
        <tr class="bg-slate-100 text-slate-800">
          <th class="text-left p-1.5 border border-slate-200 font-semibold">Indicateur</th>
          <th class="text-right p-1.5 border border-slate-200 font-bold text-[#0F766E] max-w-[110px] truncate" title="${nameA}">${nameA}</th>
          <th class="text-right p-1.5 border border-slate-200 font-bold text-slate-900 max-w-[110px] truncate" title="${nameB}">${nameB}</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(([lbl, va, vb]) => `
          <tr class="odd:bg-white even:bg-slate-50/70">
            <td class="p-1.5 border border-slate-200 text-slate-700 font-medium">${lbl}</td>
            <td class="p-1.5 border border-slate-200 text-right font-semibold text-slate-900">${va}</td>
            <td class="p-1.5 border border-slate-200 text-right font-semibold text-slate-900">${vb}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderPilotButtons() {
  const container = $('pilot-buttons');
  if (!container) return;
  container.innerHTML = dataService.pilots.map((pilot) => {
    const active = state.scale === 'commune' && state.selectedFeature?.properties?.code_insee === pilot.code_insee;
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
      if (feat) {
        if (state.scale !== 'commune') switchScale('commune', false);
        selectCommune(feat);
      }
    });
  });
}

function switchScale(newScale, resetFocus = true) {
  state.scale = newScale;
  $('scale-select').value = newScale;
  $('epci-selector-wrap').classList.toggle('hidden', newScale !== 'epci');
  $('pilots-section').classList.toggle('hidden', newScale === 'epci');

  if (newScale === 'epci') {
    state.selectedFeature = null;
    if (resetFocus) state.selectedEpciFeature = null;
    const filtered = dataService.getEpcisByType(state.epciType);
    populateEpciDropdown();
    mapEngine.setScaleMode('epci', filtered);
    if (resetFocus) mapEngine.fitAll();
  } else {
    state.selectedEpciFeature = null;
    if (resetFocus) state.selectedFeature = null;
    mapEngine.setScaleMode('commune');
    if (resetFocus) mapEngine.fitAll();
  }

  populateCompareSelects();
  renderTop10();
  updateViewTabs();
  renderDiagnostics();
  syncUrl();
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
    activeFeature: getActiveFeature(),
    isEpci: state.scale === 'epci' && Boolean(state.selectedEpciFeature),
    friches: getActiveFriches(),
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

  if (isExpert) renderExpertCharts();
}

function renderExpertCharts() {
  const p = getActiveProps();
  const budget = computeZanBudget(p.conso_11_21_ha, p.typologie);
  const env = (p.isRegional || p.isEpci) ? p.budget_zan_21_31_ha : budget.enveloppe2031Ha;
  renderAnnualTrajectoryChart('chart-annual', {
    annHab: p.ann_hab || [],
    annAct: p.ann_act || [],
    annTot: p.ann_tot || [],
    enveloppe2031Ha: env || 0
  });
}

function configureSimulatorRanges(enveloppeHa) {
  const maxSlider = Math.max(5, Math.min(400, Math.ceil(enveloppeHa * 1.5)));
  const step = maxSlider <= 10 ? 0.1 : (maxSlider <= 40 ? 0.5 : (maxSlider <= 150 ? 2 : 5));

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
  const enveloppe = (p.isRegional || p.isEpci) ? p.budget_zan_21_31_ha : (hasConso ? budget.enveloppe2031Ha : 0);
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

  const list = getActiveFriches();
  const totalSurf = list.reduce((s, f) => s + (Number(f.properties.surface_ha) || 0), 0);
  const p = getActiveProps();

  summary.innerHTML = `<strong>${formatFr(list.length, 0)} friches</strong> référencées dans <em>Cartofriches</em> (Cerema) sur <strong>${p.nom_commune}</strong>` +
    (totalSurf > 0 ? ` — surface foncière renseignée : <strong>${formatFr(totalSurf, 1)} ha</strong>.` : '.');

  if (list.length === 0) {
    container.innerHTML = `<div class="p-3 text-xs text-slate-600">Aucune friche recensée dans Cartofriches sur ce périmètre.</div>`;
    return;
  }

  const topItems = [...list]
    .sort((a, b) => (Number(b.properties.surface_ha) || 0) - (Number(a.properties.surface_ha) || 0))
    .slice(0, 12);

  container.innerHTML = topItems.map((f) => {
    const fp = f.properties;
    const [lon, lat] = f.geometry.coordinates;
    return `<button type="button" data-fly="${lat},${lon}" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 transition flex items-start justify-between gap-2">
      <div class="min-w-0">
        <div class="text-xs font-semibold text-slate-900 truncate">${fp.nom}</div>
        <div class="text-[11px] text-slate-600 truncate">${fp.commune ? `${fp.commune} · ` : ''}${fp.type} · ${fp.statut}</div>
      </div>
      <span class="text-[11px] font-bold text-[#0F766E] shrink-0">${fp.surface_ha ? `${formatFr(fp.surface_ha, 2)} ha` : 'NC'}</span>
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
    container.innerHTML = `<div class="p-3 text-xs text-slate-600">Sélectionnez une commune pilote (Saint-Denis, Gonesse ou Châteaufort) pour voir des exemples démonstratifs à désimperméabiliser.</div>`;
    return;
  }

  container.innerHTML = zones.map((z) => `
    <button type="button" data-fly="${z.coords[0]},${z.coords[1]}" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 transition">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-slate-900">${z.nom}</span>
        <span class="text-[11px] font-bold text-[#0F766E] shrink-0">${formatFr(z.surface_ha, 1)} ha</span>
      </div>
      <div class="text-[11px] text-slate-600 mt-0.5">${z.type} — ${z.note}</div>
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
  const pilot = (!p.isEpci && state.selectedFeature) ? dataService.getPilot(p.code_insee) : null;
  const hasConso = p.conso_11_21_ha !== null && p.conso_11_21_ha !== undefined;
  const budget = computeZanBudget(p.conso_11_21_ha, p.typologie);
  const enveloppe = (p.isRegional || p.isEpci) ? p.budget_zan_21_31_ha : (hasConso ? budget.enveloppe2031Ha : null);
  const equiv = computeTangibleEquivalences(p.conso_11_21_ha || 0, p.pop_2018 || 0);

  if (p.isEpci) {
    $('territory-badge').textContent = `${p.epci_type} · ${p.nb_communes} communes`;
    $('territory-title').textContent = p.epci_nom;
    $('territory-sub').textContent = `${p.nom_dep} · ${formatFr(p.pop_2018, 0)} habitants`;
    $('btn-reset-commune').classList.remove('hidden');
  } else if (p.isRegional) {
    $('territory-badge').textContent = state.scale === 'epci'
      ? `Vue régionale · ${dataService.getEpcisByType(state.epciType).length} EPCI affichés`
      : 'Vue régionale · 1 266 communes';
    $('territory-title').textContent = 'Île-de-France';
    $('territory-sub').textContent = state.scale === 'epci'
      ? 'Cliquez sur un EPCI sur la carte ou choisissez-le ci-dessus'
      : 'Cliquez sur une commune sur la carte';
    $('btn-reset-commune').classList.add('hidden');
  } else {
    $('territory-badge').textContent = `${typologyLabel(p.typologie)} · INSEE ${p.code_insee}`;
    $('territory-title').textContent = `${p.nom_commune} (${p.code_dep})`;
    $('territory-sub').textContent = `${p.nom_dep} · ${formatFr(p.pop_2018, 0)} habitants`;
    $('btn-reset-commune').classList.remove('hidden');
  }

  // EPCI shortcut card when viewing a single commune
  const epciCard = $('epci-card');
  const epciInfo = (!p.isRegional && !p.isEpci && p.epci_nom) ? dataService.getEpciSummary(p.epci_nom) : null;
  if (epciInfo) {
    epciCard.classList.remove('hidden');
    $('epci-name').textContent = `${epciInfo.epciNom} (${epciInfo.nbCommunes} communes)`;
    $('epci-stats').textContent = `Total EPCI 2011–2021 : ${formatFr(epciInfo.conso1121Ha, 1)} ha → plafond 2031 : ${formatFr(epciInfo.enveloppe2031Ha, 1)} ha`;
    $('btn-show-epci').onclick = () => {
      const epciFeat = dataService.getEpciFeature(epciInfo.epciNom);
      if (epciFeat) {
        state.epciType = 'ALL';
        $('epci-type-select').value = 'ALL';
        switchScale('epci', false);
        selectEpci(epciFeat);
      }
    };
  } else {
    epciCard.classList.add('hidden');
  }

  // Plain summary
  const summaryBox = $('citizen-summary-text');
  if (p.isEpci) {
    summaryBox.textContent = `Cette ${p.epci_type.toLowerCase()} regroupe ${p.nb_communes} communes qui ont consommé ensemble ${formatFr(p.conso_11_21_ha, 1)} ha de terres naturelles et agricoles entre 2011 et 2021 (≈ ${formatFr(equiv.terrainsFoot, 0)} terrains de foot). Enveloppe partagée 2021–2031 (-50 %) : ${formatFr(enveloppe, 1)} ha.`;
  } else if (pilot) {
    summaryBox.textContent = pilot.resume_citoyen;
  } else if (p.isRegional) {
    summaryBox.textContent = `Entre 2011 et 2021, l'Île-de-France a consommé ${formatFr(p.conso_11_21_ha, 0)} ha de terres naturelles et agricoles. Pour respecter la loi ZAN (-50 %), le plafond indicatif 2021–2031 est de ${formatFr(enveloppe, 0)} ha.`;
  } else if (!hasConso) {
    summaryBox.textContent = `Contour communal officiel chargé (${formatFr(p.pop_2018, 0)} habitants). Importez un fichier CSV du Cerema en mode Expert pour calculer son budget sol ZAN 2031.`;
  } else {
    summaryBox.textContent = `Entre 2011 et 2021, ${p.nom_commune} a consommé ${formatFr(p.conso_11_21_ha, 2)} ha de terres naturelles ou agricoles (≈ ${formatFr(equiv.terrainsFoot, 1)} terrains de foot). Plafond indicatif 2021–2031 : ${formatFr(enveloppe, 2)} ha.`;
  }

  // Population vs Soil badge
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
      popBadge.textContent = `Évolution démographique (2013–2018) : +${formatFr(pv, 0)} habitants sur le périmètre.`;
    } else {
      popBadge.className = 'rounded-lg px-2.5 py-2 text-xs font-semibold bg-slate-100 border border-slate-200 text-slate-800';
      popBadge.textContent = `Population stable / en légère baisse (${formatFr(pv, 0)} hab., 2013–2018) avec faible consommation de terres.`;
    }
  } else {
    popBadge.classList.add('hidden');
  }

  // Rural guarantee (only for individual rural communes)
  const ruralBox = $('rural-guarantee-box');
  if (!p.isRegional && !p.isEpci && hasConso && budget.garantieRuraleApplicable) {
    ruralBox.classList.remove('hidden');
    ruralBox.innerHTML = `<strong>Garantie rurale applicable (Loi du 20 juillet 2023) :</strong> le calcul à -50 % donnerait ${formatFr(budget.brut50Ha, 2)} ha, mais la loi garantit au minimum <strong>1,00 ha</strong> pour les communes rurales dotées d'un document d'urbanisme.`;
  } else {
    ruralBox.classList.add('hidden');
  }

  // 3 KPIs
  $('kpi-ref').textContent = hasConso ? `${formatFr(p.conso_11_21_ha, p.isEpci || p.isRegional ? 1 : 2)} ha` : 'Non chargé';
  $('kpi-budget').textContent = enveloppe !== null ? `${formatFr(enveloppe, p.isEpci || p.isRegional ? 1 : 2)} ha` : 'Non chargé';
  $('kpi-budget-note').textContent = (!p.isRegional && !p.isEpci && budget.garantieRuraleApplicable)
    ? 'Inclut la garantie rurale (1 ha min.)'
    : 'Plafond -50 % vs. 2011–2021';
  $('kpi-artif').textContent = p.artif_ocsge_2021_pct !== null && p.artif_ocsge_2021_pct !== undefined
    ? `${formatFr(p.artif_ocsge_2021_pct, 1)} %`
    : 'NC';

  // Tab 4 Real Imperviousness Card
  $('renat-imper-pct').textContent = p.imper_2021_pct !== null && p.imper_2021_pct !== undefined
    ? `${formatFr(p.imper_2021_pct, 1)} %`
    : 'NC';
  $('renat-imper-ha').textContent = p.imper_surface_ha !== null && p.imper_surface_ha !== undefined
    ? `${formatFr(p.imper_surface_ha, 1)} ha de bitume / bâti`
    : 'Bitume & bâti';
  $('renat-artif-pct').textContent = p.artif_ocsge_2021_pct !== null && p.artif_ocsge_2021_pct !== undefined
    ? `${formatFr(p.artif_ocsge_2021_pct, 1)} %`
    : 'NC';

  // Equivalences
  $('eq-foot').textContent = hasConso ? `${formatFr(equiv.terrainsFoot, 1)}` : '—';
  $('eq-m2hab').textContent = hasConso && equiv.m2ParHabitant !== null ? `${formatFr(equiv.m2ParHabitant, 1)} m²` : '—';
  $('eq-rain').textContent = hasConso ? `${formatFr(equiv.eauPluie30mmM3, 0)} m³` : '—';

  // Charts
  renderUsageChart('chart-usage', {
    habitatHa: p.conso_hab_11_21_ha || 0,
    activiteHa: p.conso_act_11_21_ha || 0,
    mixteHa: p.conso_mix_11_21_ha || 0
  });

  const compWrap = $('comparator-card');
  if (!p.isRegional && !p.isEpci && hasConso) {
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

  if (state.mode === 'expert') renderExpertCharts();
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
  const enveloppe = (p.isRegional || p.isEpci) ? p.budget_zan_21_31_ha : budget.enveloppe2031Ha;
  const frichesCount = getActiveFriches().length;

  sheet.innerHTML = `
    <div style="border-bottom: 2px solid #0F766E; padding-bottom: 10px; margin-bottom: 14px; display:flex; justify-content:space-between; align-items:flex-end;">
      <div>
        <div style="font-size: 9pt; text-transform: uppercase; letter-spacing: 0.08em; color: #0F766E; font-weight: 700;">Observatoire ZAN — Île-de-France</div>
        <h1 style="margin: 4px 0 2px 0; font-size: 17pt; color: #0F172A;">Fiche Territoire : ${p.nom_commune}${p.isRegional || p.isEpci ? '' : ` (${p.code_dep})`}</h1>
        <div style="font-size: 9.5pt; color: #475569;">${p.isEpci ? `${p.epci_type} · ${p.nb_communes} communes` : `Code INSEE : ${p.code_insee} · ${typologyLabel(p.typologie)}`} · Population : ${formatFr(p.pop_2018, 0)} hab.</div>
      </div>
      <div style="font-size: 8.5pt; color: #64748B; text-align:right;">Édité le ${new Date().toLocaleDateString('fr-FR')}</div>
    </div>

    <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px;">
      <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#64748B;">Consommation ENAF 2011–2021</div>
        <div style="font-size:14pt; font-weight:700; margin-top:4px;">${formatFr(p.conso_11_21_ha, 2)} ha</div>
      </div>
      <div style="border:1px solid #0F766E; background:#F0FDFA; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#0F766E;">Enveloppe ZAN 2021–2031</div>
        <div style="font-size:14pt; font-weight:700; color:#0F766E; margin-top:4px;">${formatFr(enveloppe, 2)} ha</div>
      </div>
      <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#64748B;">Imperméabilisé / Artificialisé</div>
        <div style="font-size:13pt; font-weight:700; margin-top:4px;">${formatFr(p.imper_2021_pct, 1)} % / ${formatFr(p.artif_ocsge_2021_pct, 1)} %</div>
      </div>
      <div style="border:1px solid #CBD5E1; border-radius:6px; padding:10px;">
        <div style="font-size:8.5pt; color:#64748B;">Friches Cartofriches</div>
        <div style="font-size:14pt; font-weight:700; margin-top:4px;">${formatFr(frichesCount, 0)} sites</div>
      </div>
    </div>

    <h2 style="font-size:11.5pt; color:#0F766E; margin: 12px 0 6px;">1. Répartition par usage (2011–2021) et équivalences concrètes</h2>
    <table style="width:100%; border-collapse:collapse; font-size:9.5pt; margin-bottom:14px;">
      <tr style="background:#F8FAFC;">
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Logement (Habitat)</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Zones d'activités</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Mixte / Autre</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Équivalent FIFA</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">m² / habitant</th>
        <th style="text-align:left; border:1px solid #CBD5E1; padding:6px;">Sol imperméabilisé</th>
      </tr>
      <tr>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.conso_hab_11_21_ha, 2)} ha</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.conso_act_11_21_ha, 2)} ha</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.conso_mix_11_21_ha, 2)} ha</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(equiv.terrainsFoot, 1)} terrains</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${equiv.m2ParHabitant !== null ? `${formatFr(equiv.m2ParHabitant, 1)} m²` : '—'}</td>
        <td style="border:1px solid #CBD5E1; padding:6px;">${formatFr(p.imper_surface_ha, 1)} ha (${formatFr(p.imper_2021_pct, 1)} %)</td>
      </tr>
    </table>

    <h2 style="font-size:11.5pt; color:#0F766E; margin: 12px 0 6px;">2. Cadre réglementaire et sources</h2>
    <ul style="margin:0 0 12px 18px; font-size:9.5pt; color:#334155;">
      <li><strong>2021–2031 (consommation d'ENAF) :</strong> Loi Climat et Résilience (22 août 2021) et Loi du 20 juillet 2023 (garantie rurale 1 ha). Suivi par les Fichiers fonciers (Cerema / DGFiP).</li>
      <li><strong>Horizon 2050 (artificialisation nette) :</strong> suivi en solde net via l'OCS GE et l'imperméabilisation des sols (IGN / Cerema).</li>
    </ul>
    <div style="font-size:8.5pt; color:#64748B; border-top:1px solid #CBD5E1; padding-top:8px;">
      <strong>Sources :</strong> ${dataService.sourceStatus.label} · Contours IGN (geo.api.gouv.fr).
    </div>
  `;
}

function selectCommune(feature) {
  state.selectedFeature = feature;
  state.selectedEpciFeature = null;
  mapEngine.focusFeature(feature, {
    isEpci: false,
    minZoomForAerial: state.view === 'change' || state.view === 'renaturer'
  });
  if (state.view === 'friches') mapEngine.renderFriches(getActiveFriches(), true);
  if (state.view === 'renaturer') mapEngine.renderRenaturationZones(getActiveRenatZones());
  if ($('compare-a') && !feature.properties.isExternal) {
    $('compare-a').value = feature.properties.code_insee;
    renderCompareTable();
  }
  renderDiagnostics();
  syncUrl();
}

function selectEpci(epciFeature) {
  state.selectedEpciFeature = epciFeature;
  state.selectedFeature = null;
  populateEpciDropdown();
  mapEngine.focusFeature(epciFeature, {
    isEpci: true,
    minZoomForAerial: state.view === 'change' || state.view === 'renaturer'
  });
  if (state.view === 'friches') mapEngine.renderFriches(getActiveFriches(), true);
  if ($('compare-a')) {
    $('compare-a').value = epciFeature.properties.epci_nom;
    renderCompareTable();
  }
  renderDiagnostics();
  syncUrl();
}

function resetSelection() {
  state.selectedFeature = null;
  state.selectedEpciFeature = null;
  $('search-input').value = '';
  if ($('epci-item-select')) $('epci-item-select').value = '';
  mapEngine.focusFeature(null);
  if (state.view === 'friches') mapEngine.renderFriches(getActiveFriches(), false);
  if (state.view === 'renaturer') mapEngine.renderRenaturationZones(getActiveRenatZones());
  renderDiagnostics();
  syncUrl();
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
        <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${item.source === 'idf' ? 'bg-teal-50 text-[#0F766E]' : 'bg-slate-100 text-slate-600'}">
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

        if (state.scale !== 'commune') switchScale('commune', false);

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
        if (chosen.coords) mapEngine.map.setView(chosen.coords, 15);
      });
    });
  }

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !resultsEl.contains(e.target)) closeResults();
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

function restoreFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const metric = params.get('metric');
  if (metric && METRIC_META[metric]) {
    state.mapMetric = metric;
    $('metric-select').value = metric;
    mapEngine.setMapMetric(metric);
  }

  const scale = params.get('scale');
  if (scale === 'epci') {
    switchScale('epci', false);
    const epciName = params.get('epci');
    if (epciName) {
      const feat = dataService.getEpciFeature(epciName);
      if (feat) selectEpci(feat);
    }
    return;
  }

  const code = params.get('code');
  if (code) {
    const feat = dataService.getCommune(code);
    if (feat) selectCommune(feat);
  }
}

function bindEvents() {
  $('scale-select').addEventListener('change', (e) => {
    switchScale(e.target.value, true);
  });

  $('metric-select').addEventListener('change', (e) => {
    state.mapMetric = e.target.value;
    mapEngine.setMapMetric(state.mapMetric);
    renderTop10();
    syncUrl();
  });

  $('epci-type-select').addEventListener('change', (e) => {
    state.epciType = e.target.value;
    state.selectedEpciFeature = null;
    const filtered = dataService.getEpcisByType(state.epciType);
    populateEpciDropdown();
    mapEngine.setScaleMode('epci', filtered);
    mapEngine.fitAll();
    renderTop10();
    renderDiagnostics();
    syncUrl();
  });

  $('epci-item-select').addEventListener('change', (e) => {
    const name = e.target.value;
    if (!name) {
      resetSelection();
      return;
    }
    const feat = dataService.getEpciFeature(name);
    if (feat) selectEpci(feat);
  });

  // Shareable URL Copy button
  $('btn-copy-link').addEventListener('click', async () => {
    const url = buildShareUrl();
    const btn = $('btn-copy-link');
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    const prev = btn.textContent;
    btn.textContent = 'Lien copié !';
    btn.classList.add('border-[#0F766E]', 'text-[#0F766E]', 'bg-[#F0FDFA]');
    setTimeout(() => {
      btn.textContent = prev;
      btn.classList.remove('border-[#0F766E]', 'text-[#0F766E]', 'bg-[#F0FDFA]');
    }, 1800);
  });

  // 1v1 Comparator selects
  $('compare-a').addEventListener('change', renderCompareTable);
  $('compare-b').addEventListener('change', renderCompareTable);

  // Mode Simple / Expert
  $('btn-mode-citoyen').addEventListener('click', () => {
    state.mode = 'citoyen';
    updateModeUI();
  });
  $('btn-mode-expert').addEventListener('click', () => {
    state.mode = 'expert';
    updateModeUI();
  });

  // 4 Views
  document.querySelectorAll('[data-view-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.viewTab;
      updateViewTabs();
    });
  });

  $('hist-period-select').addEventListener('change', (e) => {
    const period = e.target.value;
    $('swipe-pill-left').textContent = `Avant · IGN ${period}`;
    mapEngine.setHistoricalPeriod(period);
  });

  $('toggle-env-context').addEventListener('change', (e) => {
    state.envContext = e.target.checked;
    mapEngine.setEnvironmentalContext(state.envContext);
  });

  $('btn-reset-commune').addEventListener('click', resetSelection);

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

  $('mobile-sheet-toggle').addEventListener('click', () => {
    const panel = $('side-panel');
    const isOpen = panel.classList.toggle('sheet-open');
    $('mobile-sheet-label').textContent = isOpen ? 'Réduire les chiffres' : 'Ouvrir les chiffres';
  });

  $('btn-export-csv').addEventListener('click', () => {
    const csv = dataService.exportCommunesCsv(state.selectedFeature);
    const name = state.selectedFeature
      ? `zan_${state.selectedFeature.properties.code_insee}.csv`
      : 'zan_ile_de_france_communes.csv';
    downloadBlob(csv, name, 'text/csv;charset=utf-8;');
  });

  $('btn-export-geojson').addEventListener('click', () => {
    const target = state.scale === 'epci' && state.selectedEpciFeature
      ? state.selectedEpciFeature
      : state.selectedFeature;
    const gj = dataService.exportGeoJson(target);
    downloadBlob(gj, 'zan_ile_de_france.geojson', 'application/geo+json;charset=utf-8;');
  });

  $('btn-print-fiche').addEventListener('click', () => window.print());

  $('input-import-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    const feedback = $('import-feedback');
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.csv')) {
        const count = dataService.importCeremaCsvText(text, file.name);
        mapEngine.loadCommunes(dataService.communes);
        renderTop10();
        renderDiagnostics();
        feedback.className = 'text-xs font-medium text-emerald-700 mt-1.5';
        feedback.textContent = `Import réussi : ${count} communes mises à jour depuis ${file.name}.`;
      } else if (file.name.toLowerCase().endsWith('.geojson') || file.name.toLowerCase().endsWith('.json')) {
        const count = dataService.importFrichesGeoJsonText(text, file.name);
        if (state.view === 'friches') mapEngine.renderFriches(getActiveFriches(), Boolean(getActiveFeature()));
        renderDiagnostics();
        feedback.className = 'text-xs font-medium text-emerald-700 mt-1.5';
        feedback.textContent = `Import réussi : ${count} friches chargées depuis ${file.name}.`;
      } else {
        throw new Error('Format non pris en charge (utilisez .csv ou .geojson).');
      }
    } catch (err) {
      feedback.className = 'text-xs font-medium text-rose-600 mt-1.5';
      feedback.textContent = `Erreur d'import : ${err.message}`;
    } finally {
      e.target.value = '';
    }
  });
}

async function bootstrap() {
  initGlossary(document);
  mapEngine = new MapEngine('map', {
    onSelectCommune: (feat) => selectCommune(feat),
    onSelectEpci: (feat) => selectEpci(feat)
  });

  bindSearch();
  bindEvents();

  try {
    await dataService.init();
    mapEngine.loadCommunes(dataService.communes);
    mapEngine.loadEpcis(dataService.epcis);
    populateEpciDropdown();
    populateCompareSelects();
    renderTop10();
    renderDiagnostics();
    updateViewTabs();
    updateModeUI();
    restoreFromUrl();
    $('map-loader').classList.add('hidden');
  } catch (err) {
    $('map-loader').innerHTML = `<div class="text-sm text-rose-700 bg-white px-4 py-3 rounded-xl border border-rose-200 shadow-xs">Erreur de chargement : ${err.message}</div>`;
  }
}

bootstrap();
