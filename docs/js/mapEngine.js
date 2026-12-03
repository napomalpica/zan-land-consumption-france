/**
 * Moteur cartographique Leaflet + Géoplateforme IGN WMTS.
 * - Plan IGN v2 (GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2)
 * - Orthophoto actuelle (ORTHOIMAGERY.ORTHOPHOTOS)
 * - Orthophoto historique (ORTHOIMAGERY.ORTHOPHOTOS2011-2015 / 2006-2010)
 * - Comparateur visuel Avant / Après (swipe fluide souris + tactile)
 * - 4 vues thématiques : Ce qui a changé, Budget sol 2031, Où reconstruire ?, Où renaturer ?
 */

import { formatFr } from './zanMetrics.js';

function ignWmtsUrl(layer, format = 'image/jpeg') {
  return `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=normal&FORMAT=${format}&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
}

export class MapEngine {
  constructor(containerId, callbacks = {}) {
    this.containerId = containerId;
    this.onSelectCommune = callbacks.onSelectCommune || (() => {});
    this.currentView = 'budget'; // 'change' | 'budget' | 'friches' | 'renaturer'
    this.historicalPeriod = '2011-2015';
    this.envContextEnabled = false;
    this.swipeRatio = 0.5;
    this.selectedCode = null;
    this.externalLayer = null;

    this.map = L.map(containerId, {
      zoomControl: true,
      preferCanvas: true,
      minZoom: 6,
      maxZoom: 18
    }).setView([48.72, 2.48], 9);

    // Custom panes for clean visual hierarchy and smooth swipe clipping
    this.map.createPane('historicalOrthoPane');
    this.map.getPane('historicalOrthoPane').style.zIndex = 250;
    this.map.getPane('historicalOrthoPane').style.pointerEvents = 'none';

    this.map.createPane('choroplethPane');
    this.map.getPane('choroplethPane').style.zIndex = 350;

    this.map.createPane('contextPane');
    this.map.getPane('contextPane').style.zIndex = 365;
    this.map.getPane('contextPane').style.pointerEvents = 'none';

    this.map.createPane('selectedOutlinePane');
    this.map.getPane('selectedOutlinePane').style.zIndex = 390;
    this.map.getPane('selectedOutlinePane').style.pointerEvents = 'none';

    this.map.createPane('markersPane');
    this.map.getPane('markersPane').style.zIndex = 420;

    // Official IGN Géoplateforme WMTS layers with clean fallback
    this.planIgnLayer = L.tileLayer(ignWmtsUrl('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'), {
      attribution: '&copy; IGN — Géoplateforme (Plan IGN v2)',
      maxZoom: 18,
      crossOrigin: true
    });

    this.orthoCurrentLayer = L.tileLayer(ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg'), {
      attribution: '&copy; IGN — Géoplateforme (BD ORTHO actuelle)',
      maxZoom: 18,
      crossOrigin: true
    });

    this.orthoHist2011Layer = L.tileLayer(ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS2011-2015', 'image/jpeg'), {
      pane: 'historicalOrthoPane',
      attribution: '&copy; IGN — Orthophoto historique 2011–2015',
      maxZoom: 18,
      crossOrigin: true
    });

    this.orthoHist2006Layer = L.tileLayer(ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS2006-2010', 'image/jpeg'), {
      pane: 'historicalOrthoPane',
      attribution: '&copy; IGN — Orthophoto historique 2006–2010',
      maxZoom: 18,
      crossOrigin: true
    });

    this.fallbackCartoLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 18
    });

    // Graceful fallback if IGN tiles fail
    let ignErrors = 0;
    this.planIgnLayer.on('tileerror', () => {
      ignErrors += 1;
      if (ignErrors === 6 && !this.map.hasLayer(this.fallbackCartoLayer)) {
        this.fallbackCartoLayer.addTo(this.map);
      }
    });

    this.planIgnLayer.addTo(this.map);

    this.communesLayer = null;
    this.selectedOutlineLayer = null;
    this.frichesGroup = L.layerGroup().addTo(this.map);
    this.renatGroup = L.layerGroup().addTo(this.map);
    this.envContextGroup = L.layerGroup();
    this.legendControl = null;

    this.initResizeObserver();
    this.initSwipeHandlers();
    this.map.on('move zoom resize', () => this.applySwipeClip());
  }

  initResizeObserver() {
    const el = document.getElementById(this.containerId);
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      this.map.invalidateSize({ animate: false });
      this.applySwipeClip();
    });
    ro.observe(el);
  }

  initSwipeHandlers() {
    const divider = document.getElementById('swipe-divider');
    const stage = document.getElementById('map-stage');
    if (!divider || !stage) return;

    let dragging = false;

    const updateFromClientX = (clientX) => {
      const rect = stage.getBoundingClientRect();
      const raw = (clientX - rect.left) / Math.max(rect.width, 1);
      this.swipeRatio = Math.min(0.92, Math.max(0.08, raw));
      divider.style.left = `${this.swipeRatio * 100}%`;
      this.applySwipeClip();
    };

    divider.addEventListener('pointerdown', (e) => {
      dragging = true;
      divider.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });

    divider.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      updateFromClientX(e.clientX);
    });

    divider.addEventListener('pointerup', () => {
      dragging = false;
    });

    divider.addEventListener('pointercancel', () => {
      dragging = false;
    });
  }

  applySwipeClip() {
    const pane = this.map.getPane('historicalOrthoPane');
    if (!pane) return;
    if (this.currentView !== 'change') {
      pane.style.clip = '';
      return;
    }
    const size = this.map.getSize();
    const nw = this.map.containerPointToLayerPoint([0, 0]);
    const se = this.map.containerPointToLayerPoint(size);
    const clipX = Math.round(nw.x + size.x * this.swipeRatio);
    pane.style.clip = `rect(${nw.y}px, ${clipX}px, ${se.y}px, ${nw.x}px)`;
  }

  getChoroplethColor(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return '#E2E8F0';
    return val > 50 ? '#7C2D12' :
           val > 30 ? '#C2410C' :
           val > 15 ? '#EA580C' :
           val > 5  ? '#F59E0B' :
           val > 1  ? '#FDE68A' : '#ECFDF5';
  }

  loadCommunes(features) {
    this.communeFeatures = features;
    if (this.communesLayer) this.map.removeLayer(this.communesLayer);

    this.communesLayer = L.geoJSON({ type: 'FeatureCollection', features }, {
      pane: 'choroplethPane',
      style: (feat) => this.styleCommune(feat),
      onEachFeature: (feat, layer) => {
        const p = feat.properties;
        layer.bindTooltip(
          `<div class="text-xs"><strong>${p.nom_commune} (${p.code_dep})</strong><br>` +
          `ENAF 2011–2021 : <strong>${formatFr(p.conso_11_21_ha, 1)} ha</strong><br>` +
          `Artificialisation 2021 (OCS GE) : ${formatFr(p.artif_ocsge_2021_pct, 1)} %</div>`,
          { sticky: true, direction: 'top', opacity: 0.96 }
        );
        layer.on('mouseover', () => {
          if (this.currentView === 'budget') {
            layer.setStyle({ weight: 1.8, color: '#0F172A', fillOpacity: 0.78 });
          }
        });
        layer.on('mouseout', () => {
          this.communesLayer.resetStyle(layer);
        });
        layer.on('click', () => this.onSelectCommune(feat));
      }
    }).addTo(this.map);

    this.buildEnvironmentalContextLayer(features);
    this.fitAll();
    this.updateLegend();
  }

  buildEnvironmentalContextLayer(features) {
    this.envContextGroup.clearLayers();
    const hotCommunes = features.filter((f) => (Number(f.properties.artif_ocsge_2021_pct) || 0) >= 70);
    L.geoJSON({ type: 'FeatureCollection', features: hotCommunes }, {
      pane: 'contextPane',
      style: {
        color: '#DC2626',
        weight: 1.2,
        fillColor: '#DC2626',
        fillOpacity: 0.24,
        dashArray: '4 3'
      }
    }).addTo(this.envContextGroup);
  }

  styleCommune(feat) {
    const p = feat.properties;
    const isSelected = this.selectedCode === p.code_insee;
    if (this.currentView === 'budget') {
      return {
        fillColor: this.getChoroplethColor(p.conso_11_21_ha),
        weight: isSelected ? 2.4 : 0.55,
        color: isSelected ? '#0F172A' : '#64748B',
        fillOpacity: isSelected ? 0.72 : 0.52
      };
    }
    // In change / friches / renaturer views, keep base map & aerial photography unobstructed
    return {
      fillColor: 'transparent',
      weight: isSelected ? 2.5 : 0.45,
      color: isSelected ? '#1B4332' : 'rgba(100,116,139,0.35)',
      fillOpacity: 0
    };
  }

  fitAll() {
    if (this.communesLayer) {
      this.map.fitBounds(this.communesLayer.getBounds(), { padding: [24, 24] });
    }
  }

  focusCommune(feature, minZoomForAerial = false) {
    if (this.selectedOutlineLayer) {
      this.map.removeLayer(this.selectedOutlineLayer);
      this.selectedOutlineLayer = null;
    }
    if (this.externalLayer) {
      this.map.removeLayer(this.externalLayer);
      this.externalLayer = null;
    }

    if (!feature) {
      this.selectedCode = null;
      if (this.communesLayer) this.communesLayer.setStyle((f) => this.styleCommune(f));
      this.fitAll();
      return;
    }

    this.selectedCode = feature.properties.code_insee;
    if (this.communesLayer) this.communesLayer.setStyle((f) => this.styleCommune(f));

    const outlineStyle = this.currentView === 'change' || this.currentView === 'renaturer'
      ? { color: '#FACC15', weight: 3, fillOpacity: 0, dashArray: '6 4' }
      : { color: '#1B4332', weight: 3, fillOpacity: 0 };

    this.selectedOutlineLayer = L.geoJSON(feature, {
      pane: 'selectedOutlinePane',
      style: outlineStyle
    }).addTo(this.map);

    const bounds = this.selectedOutlineLayer.getBounds();
    if (bounds.isValid()) {
      this.map.fitBounds(bounds, { padding: [36, 36], maxZoom: minZoomForAerial ? 15 : 13 });
      if (minZoomForAerial && this.map.getZoom() < 14) {
        this.map.setZoom(14);
      }
    }
  }

  setHistoricalPeriod(period) {
    this.historicalPeriod = period;
    if (this.currentView === 'change') {
      this.applyBaseLayers();
    }
  }

  setEnvironmentalContext(enabled) {
    this.envContextEnabled = Boolean(enabled);
    if (this.envContextEnabled) {
      this.envContextGroup.addTo(this.map);
    } else if (this.map.hasLayer(this.envContextGroup)) {
      this.map.removeLayer(this.envContextGroup);
    }
    this.updateLegend();
  }

  applyBaseLayers() {
    [this.planIgnLayer, this.orthoCurrentLayer, this.orthoHist2011Layer, this.orthoHist2006Layer].forEach((l) => {
      if (this.map.hasLayer(l)) this.map.removeLayer(l);
    });

    if (this.currentView === 'change') {
      this.orthoCurrentLayer.addTo(this.map);
      if (this.historicalPeriod === '2006-2010') {
        this.orthoHist2006Layer.addTo(this.map);
      } else {
        this.orthoHist2011Layer.addTo(this.map);
      }
    } else if (this.currentView === 'renaturer') {
      this.orthoCurrentLayer.addTo(this.map);
    } else {
      this.planIgnLayer.addTo(this.map);
    }
    this.applySwipeClip();
  }

  setView(viewName, { selectedFeature = null, friches = [], renatZones = [] } = {}) {
    this.currentView = viewName;
    this.applyBaseLayers();

    // Toggle Swipe UI
    const swipeOverlay = document.getElementById('swipe-overlay');
    if (swipeOverlay) {
      swipeOverlay.classList.toggle('hidden', viewName !== 'change');
    }

    if (this.communesLayer) {
      this.communesLayer.setStyle((f) => this.styleCommune(f));
    }

    // Refresh outline color for high visibility over aerial imagery vs Plan IGN
    if (selectedFeature && this.selectedOutlineLayer) {
      const outlineStyle = viewName === 'change' || viewName === 'renaturer'
        ? { color: '#FACC15', weight: 3, fillOpacity: 0, dashArray: '6 4' }
        : { color: '#1B4332', weight: 3, fillOpacity: 0 };
      this.selectedOutlineLayer.setStyle(outlineStyle);
    }

    // Populate Friches layer when active
    this.frichesGroup.clearLayers();
    if (viewName === 'friches') {
      this.renderFriches(friches, selectedFeature?.properties?.code_insee || null);
    }

    // Populate Renaturation demo layer when active
    this.renatGroup.clearLayers();
    if (viewName === 'renaturer') {
      this.renderRenaturationZones(renatZones);
    }

    // Zoom closer automatically on Avant/Après if currently at regional zoom
    if (viewName === 'change' && this.map.getZoom() < 13) {
      if (selectedFeature) {
        this.focusCommune(selectedFeature, true);
      } else {
        this.map.setView([48.987, 2.453], 14); // Gonesse (commune pilote périurbaine)
      }
    }

    this.updateLegend();
  }

  renderFriches(friches, focusInsee = null) {
    this.frichesGroup.clearLayers();
    const list = focusInsee
      ? friches.filter((f) => f.properties.code_insee === focusInsee)
      : friches;

    const toDisplay = list.length > 0 ? list : friches;

    for (const f of toDisplay) {
      if (!f.geometry || f.geometry.type !== 'Point') continue;
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties;
      const statutLow = (p.statut || '').toLowerCase();
      const fill = statutLow.includes('avec projet') ? '#1B4332'
        : statutLow.includes('reconvertie') ? '#0F766E'
        : '#D97706';

      const marker = L.circleMarker([lat, lon], {
        pane: 'markersPane',
        radius: focusInsee ? 8 : 5,
        color: '#FFFFFF',
        weight: 1.6,
        fillColor: fill,
        fillOpacity: 0.92
      });

      const surfText = p.surface_ha ? `${formatFr(p.surface_ha, 2)} ha` : 'Surface non renseignée';
      marker.bindPopup(`
        <div class="text-xs leading-snug max-w-[230px]">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 mb-0.5">${p.source || 'Cartofriches (Cerema)'}</div>
          <div class="font-bold text-slate-900 mb-1">${p.nom}</div>
          <div><strong>Commune :</strong> ${p.commune || p.code_insee}</div>
          <div><strong>Type :</strong> ${p.type || 'Non précisé'}</div>
          <div><strong>Statut :</strong> ${p.statut || 'Non précisé'}</div>
          <div><strong>Surface foncière :</strong> ${surfText}</div>
        </div>
      `);
      marker.addTo(this.frichesGroup);
    }
  }

  renderRenaturationZones(zones) {
    this.renatGroup.clearLayers();
    for (const z of zones) {
      const circle = L.circle(z.coords, {
        pane: 'markersPane',
        radius: Math.max(85, Math.sqrt((z.surface_ha || 1) * 10000 / Math.PI)),
        color: '#0D9488',
        weight: 2.2,
        fillColor: '#14B8A6',
        fillOpacity: 0.35
      });
      circle.bindPopup(`
        <div class="text-xs leading-snug max-w-[240px]">
          <div class="inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 mb-1">Zone démonstrative</div>
          <div class="font-bold text-slate-900 mb-1">${z.nom}</div>
          <div><strong>Type :</strong> ${z.type}</div>
          <div><strong>Surface illustrative :</strong> ${formatFr(z.surface_ha, 1)} ha</div>
          <p class="text-[11px] text-slate-600 mt-1 mb-0">${z.note}</p>
        </div>
      `);
      circle.addTo(this.renatGroup);
    }
  }

  updateLegend() {
    if (this.legendControl) {
      this.map.removeControl(this.legendControl);
      this.legendControl = null;
    }

    this.legendControl = L.control({ position: 'bottomright' });
    this.legendControl.onAdd = () => {
      const div = L.DomUtil.create('div', 'map-legend');
      if (this.currentView === 'budget') {
        const grades = [
          { label: '0 – 1 ha', color: '#ECFDF5' },
          { label: '1 – 5 ha', color: '#FDE68A' },
          { label: '5 – 15 ha', color: '#F59E0B' },
          { label: '15 – 30 ha', color: '#EA580C' },
          { label: '30 – 50 ha', color: '#C2410C' },
          { label: '50 ha et +', color: '#7C2D12' }
        ];
        div.innerHTML = `<div class="font-semibold text-slate-800 mb-1">Consommation ENAF 2011–2021</div>` +
          grades.map((g) => `<div class="flex items-center gap-1.5"><span style="background:${g.color};width:12px;height:12px;display:inline-block;border:1px solid rgba(15,23,42,0.2);border-radius:2px;"></span><span>${g.label}</span></div>`).join('') +
          `<div class="text-[10px] text-slate-400 mt-1">Fond : Plan IGN v2 · Cerema</div>`;
      } else if (this.currentView === 'change') {
        div.innerHTML = `<div class="font-semibold text-slate-800 mb-1">Comparateur IGN Avant / Après</div>
          <div>Glissez la poignée centrale pour comparer l'orthophoto historique (${this.historicalPeriod}) et l'orthophoto actuelle.</div>`;
      } else if (this.currentView === 'friches') {
        div.innerHTML = `<div class="font-semibold text-slate-800 mb-1">Friches recensées (Cartofriches)</div>
          <div class="flex items-center gap-1.5"><span style="background:#1B4332;width:11px;height:11px;border-radius:999px;display:inline-block;"></span><span>Friche avec projet</span></div>
          <div class="flex items-center gap-1.5"><span style="background:#D97706;width:11px;height:11px;border-radius:999px;display:inline-block;"></span><span>Friche potentielle / sans projet</span></div>
          <div class="flex items-center gap-1.5"><span style="background:#0F766E;width:11px;height:11px;border-radius:999px;display:inline-block;"></span><span>Friche reconvertie</span></div>`;
      } else {
        div.innerHTML = `<div class="font-semibold text-slate-800 mb-1">Renaturation & contexte</div>
          <div class="flex items-center gap-1.5"><span style="background:#14B8A6;width:11px;height:11px;border-radius:999px;display:inline-block;border:1px solid #0D9488;"></span><span>Zones démonstratives (pilotes)</span></div>` +
          (this.envContextEnabled
            ? `<div class="flex items-center gap-1.5 mt-1"><span style="background:rgba(220,38,38,0.3);width:11px;height:11px;border:1px dashed #DC2626;display:inline-block;"></span><span>Forte imperméabilisation (OCS GE ≥ 70 % : vigilance ICU / ruissellement)</span></div>`
            : '');
      }
      return div;
    };
    this.legendControl.addTo(this.map);
  }
}
