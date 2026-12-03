/**
 * Moteur cartographique Leaflet + Géoplateforme IGN WMTS.
 * - Échelle sélectionnable dès l'accueil : Par commune (1 266) OU Par EPCI (52 intercommunalités, filtrables par type)
 * - zoomSnap: 0.25 pour que l'Île-de-France remplisse proprement l'écran quelle que soit sa taille
 * - 4 vues : Avant / Après (swipe IGN), Budget sol 2031, Terrains à réutiliser (Cartofriches), Remettre de la nature
 */

import { formatFr } from './zanMetrics.js';

function ignWmtsUrl(layer, format = 'image/jpeg') {
  return `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=normal&FORMAT=${format}&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
}

export class MapEngine {
  constructor(containerId, callbacks = {}) {
    this.containerId = containerId;
    this.onSelectCommune = callbacks.onSelectCommune || (() => {});
    this.onSelectEpci = callbacks.onSelectEpci || (() => {});
    this.scaleMode = 'commune';   // 'commune' | 'epci'
    this.currentView = 'budget';  // 'change' | 'budget' | 'friches' | 'renaturer'
    this.historicalPeriod = '2011-2015';
    this.envContextEnabled = false;
    this.swipeRatio = 0.5;
    this.selectedCode = null;
    this.selectedEpciName = null;

    this.map = L.map(containerId, {
      zoomControl: true,
      preferCanvas: true,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      minZoom: 6,
      maxZoom: 18
    }).setView([48.70, 2.50], 9.25);

    this.map.createPane('neutralGrayPane');
    this.map.getPane('neutralGrayPane').style.zIndex = 200;
    this.map.getPane('neutralGrayPane').style.filter = 'grayscale(100%) contrast(0.92) brightness(1.08)';
    this.map.getPane('neutralGrayPane').style.opacity = '0.68';
    this.map.getPane('neutralGrayPane').style.pointerEvents = 'none';

    this.map.createPane('historicalOrthoPane');
    this.map.getPane('historicalOrthoPane').style.zIndex = 250;
    this.map.getPane('historicalOrthoPane').style.pointerEvents = 'none';

    this.map.createPane('choroplethPane');
    this.map.getPane('choroplethPane').style.zIndex = 350;

    this.map.createPane('contextPane');
    this.map.getPane('contextPane').style.zIndex = 365;
    this.map.getPane('contextPane').style.pointerEvents = 'none';

    this.map.createPane('selectedOutlinePane');
    this.map.getPane('selectedOutlinePane').style.zIndex = 395;
    this.map.getPane('selectedOutlinePane').style.pointerEvents = 'none';

    this.map.createPane('markersPane');
    this.map.getPane('markersPane').style.zIndex = 425;

    // Neutral grayscale Plan IGN v2 (free, official, zero API key)
    this.neutralBaseLayer = L.tileLayer(ignWmtsUrl('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'), {
      pane: 'neutralGrayPane',
      attribution: '&copy; IGN — Géoplateforme (Plan IGN v2)',
      maxZoom: 18,
      crossOrigin: true
    });

    this.planIgnLayer = L.tileLayer(ignWmtsUrl('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'), {
      attribution: '&copy; IGN — Géoplateforme (Plan IGN v2)',
      maxZoom: 18,
      crossOrigin: true
    });

    this.orthoCurrentLayer = L.tileLayer(ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg'), {
      attribution: '&copy; IGN — Géoplateforme (Photo aérienne actuelle)',
      maxZoom: 18,
      crossOrigin: true
    });

    this.orthoHist2011Layer = L.tileLayer(ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS2011-2015', 'image/jpeg'), {
      pane: 'historicalOrthoPane',
      attribution: '&copy; IGN — Photo aérienne 2011–2015',
      maxZoom: 18,
      crossOrigin: true
    });

    this.orthoHist2006Layer = L.tileLayer(ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS2006-2010', 'image/jpeg'), {
      pane: 'historicalOrthoPane',
      attribution: '&copy; IGN — Photo aérienne 2006–2010',
      maxZoom: 18,
      crossOrigin: true
    });

    this.neutralBaseLayer.addTo(this.map);

    this.communesLayer = null;
    this.epcisLayer = null;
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
      if (dragging) updateFromClientX(e.clientX);
    });
    divider.addEventListener('pointerup', () => { dragging = false; });
    divider.addEventListener('pointercancel', () => { dragging = false; });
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

  getCommuneColor(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return '#E2E8F0';
    return val > 50 ? '#0F172A' :
           val > 30 ? '#0F766E' :
           val > 15 ? '#14B8A6' :
           val > 5  ? '#5EEAD4' :
           val > 1  ? '#CCFBF1' : '#F8FAFC';
  }

  getEpciColor(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return '#E2E8F0';
    return val > 600 ? '#0F172A' :
           val > 350 ? '#0F766E' :
           val > 200 ? '#14B8A6' :
           val > 100 ? '#5EEAD4' :
           val > 40  ? '#CCFBF1' : '#F8FAFC';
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
          `<div class="text-xs text-slate-900"><strong>${p.nom_commune} (${p.code_dep})</strong><br>` +
          `Terres consommées (2011–2021) : <strong>${formatFr(p.conso_11_21_ha, 1)} ha</strong><br>` +
          `Sol déjà artificialisé : ${formatFr(p.artif_ocsge_2021_pct, 1)} %</div>`,
          { sticky: true, direction: 'top', opacity: 0.98 }
        );
        layer.on('mouseover', () => {
          if (this.currentView === 'budget') {
            layer.setStyle({ weight: 2.2, color: '#0F172A', fillOpacity: 0.92 });
          }
        });
        layer.on('mouseout', () => this.communesLayer.resetStyle(layer));
        layer.on('click', () => this.onSelectCommune(feat));
      }
    });

    this.buildEnvironmentalContextLayer(features);
    if (this.scaleMode === 'commune') {
      this.communesLayer.addTo(this.map);
      this.fitAll();
    }
    this.updateLegend();
  }

  loadEpcis(features) {
    this.epciFeatures = features;
    if (this.epcisLayer) this.map.removeLayer(this.epcisLayer);

    this.epcisLayer = L.geoJSON({ type: 'FeatureCollection', features }, {
      pane: 'choroplethPane',
      style: (feat) => this.styleEpci(feat),
      onEachFeature: (feat, layer) => {
        const p = feat.properties;
        layer.bindTooltip(
          `<div class="text-xs text-slate-900"><strong>${p.epci_nom}</strong><br>` +
          `<span class="text-slate-600">${p.epci_type} · ${p.nb_communes} communes</span><br>` +
          `Consommé 2011–2021 : <strong>${formatFr(p.conso_11_21_ha, 1)} ha</strong><br>` +
          `Plafond ZAN 2031 : <strong>${formatFr(p.budget_zan_21_31_ha, 1)} ha</strong></div>`,
          { sticky: true, direction: 'top', opacity: 0.98 }
        );
        layer.on('mouseover', () => {
          if (this.currentView === 'budget') {
            layer.setStyle({ weight: 2.6, color: '#0F172A', fillOpacity: 0.92 });
          }
        });
        layer.on('mouseout', () => this.epcisLayer.resetStyle(layer));
        layer.on('click', () => this.onSelectEpci(feat));
      }
    });

    if (this.scaleMode === 'epci') {
      this.epcisLayer.addTo(this.map);
      this.fitAll();
    }
    this.updateLegend();
  }

  setScaleMode(mode, filteredEpciFeatures = null) {
    this.scaleMode = mode;
    if (this.communesLayer && this.map.hasLayer(this.communesLayer)) {
      this.map.removeLayer(this.communesLayer);
    }
    if (this.epcisLayer && this.map.hasLayer(this.epcisLayer)) {
      this.map.removeLayer(this.epcisLayer);
    }
    if (this.selectedOutlineLayer) {
      this.map.removeLayer(this.selectedOutlineLayer);
      this.selectedOutlineLayer = null;
    }

    if (mode === 'epci') {
      if (filteredEpciFeatures) {
        this.loadEpcis(filteredEpciFeatures);
      } else if (this.epcisLayer) {
        this.epcisLayer.addTo(this.map);
      }
    } else if (this.communesLayer) {
      this.communesLayer.addTo(this.map);
      this.communesLayer.setStyle((f) => this.styleCommune(f));
    }
    this.updateLegend();
  }

  buildEnvironmentalContextLayer(features) {
    this.envContextGroup.clearLayers();
    const hotCommunes = features.filter((f) => (Number(f.properties.artif_ocsge_2021_pct) || 0) >= 70);
    L.geoJSON({ type: 'FeatureCollection', features: hotCommunes }, {
      pane: 'contextPane',
      style: {
        color: '#E11D48',
        weight: 1.8,
        fillColor: '#F43F5E',
        fillOpacity: 0.28,
        dashArray: '5 3'
      }
    }).addTo(this.envContextGroup);
  }

  styleCommune(feat) {
    const p = feat.properties;
    const isSelected = this.selectedCode === p.code_insee;
    if (this.currentView === 'budget') {
      return {
        fillColor: this.getCommuneColor(p.conso_11_21_ha),
        weight: isSelected ? 3 : 0.65,
        color: isSelected ? '#E11D48' : '#475569',
        fillOpacity: isSelected ? 0.92 : 0.78
      };
    }
    return {
      fillColor: 'transparent',
      weight: isSelected ? 3 : 0.55,
      color: isSelected ? '#FACC15' : 'rgba(15,23,42,0.35)',
      fillOpacity: 0
    };
  }

  styleEpci(feat) {
    const p = feat.properties;
    const isSelected = this.selectedEpciName === p.epci_nom;
    if (this.currentView === 'budget') {
      return {
        fillColor: this.getEpciColor(p.conso_11_21_ha),
        weight: isSelected ? 3.2 : 1.4,
        color: isSelected ? '#E11D48' : '#1E293B',
        fillOpacity: isSelected ? 0.90 : 0.74
      };
    }
    return {
      fillColor: 'transparent',
      weight: isSelected ? 3.2 : 1.2,
      color: isSelected ? '#FACC15' : 'rgba(15,23,42,0.55)',
      fillOpacity: 0
    };
  }

  fitAll() {
    const activeLayer = this.scaleMode === 'epci' ? this.epcisLayer : this.communesLayer;
    if (activeLayer && activeLayer.getBounds().isValid()) {
      this.map.fitBounds(activeLayer.getBounds(), { padding: [10, 10] });
    }
  }

  focusFeature(feature, { isEpci = false, minZoomForAerial = false } = {}) {
    if (this.selectedOutlineLayer) {
      this.map.removeLayer(this.selectedOutlineLayer);
      this.selectedOutlineLayer = null;
    }

    if (!feature) {
      this.selectedCode = null;
      this.selectedEpciName = null;
      if (this.communesLayer) this.communesLayer.setStyle((f) => this.styleCommune(f));
      if (this.epcisLayer) this.epcisLayer.setStyle((f) => this.styleEpci(f));
      this.fitAll();
      return;
    }

    if (isEpci) {
      this.selectedCode = null;
      this.selectedEpciName = feature.properties.epci_nom;
      if (this.epcisLayer) this.epcisLayer.setStyle((f) => this.styleEpci(f));
    } else {
      this.selectedEpciName = null;
      this.selectedCode = feature.properties.code_insee;
      if (this.communesLayer) this.communesLayer.setStyle((f) => this.styleCommune(f));
    }

    const outlineStyle = this.currentView === 'change' || this.currentView === 'renaturer'
      ? { color: '#FACC15', weight: 3.5, fillOpacity: 0, dashArray: '7 4' }
      : { color: '#E11D48', weight: 3.5, fillOpacity: 0 };

    this.selectedOutlineLayer = L.geoJSON(feature, {
      pane: 'selectedOutlinePane',
      style: outlineStyle
    }).addTo(this.map);

    const bounds = this.selectedOutlineLayer.getBounds();
    if (bounds.isValid()) {
      this.map.fitBounds(bounds, { padding: [30, 30], maxZoom: minZoomForAerial ? 15 : (isEpci ? 12 : 13) });
      if (minZoomForAerial && this.map.getZoom() < 13.5) {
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
    [this.neutralBaseLayer, this.planIgnLayer, this.orthoCurrentLayer, this.orthoHist2011Layer, this.orthoHist2006Layer].forEach((l) => {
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
    } else if (this.currentView === 'friches') {
      this.planIgnLayer.addTo(this.map);
    } else {
      this.neutralBaseLayer.addTo(this.map);
    }
    this.applySwipeClip();
  }

  setView(viewName, { activeFeature = null, isEpci = false, friches = [], renatZones = [] } = {}) {
    this.currentView = viewName;
    this.applyBaseLayers();

    const swipeOverlay = document.getElementById('swipe-overlay');
    if (swipeOverlay) {
      swipeOverlay.classList.toggle('hidden', viewName !== 'change');
    }

    if (this.communesLayer) this.communesLayer.setStyle((f) => this.styleCommune(f));
    if (this.epcisLayer) this.epcisLayer.setStyle((f) => this.styleEpci(f));

    if (activeFeature && this.selectedOutlineLayer) {
      const outlineStyle = viewName === 'change' || viewName === 'renaturer'
        ? { color: '#FACC15', weight: 3.5, fillOpacity: 0, dashArray: '7 4' }
        : { color: '#E11D48', weight: 3.5, fillOpacity: 0 };
      this.selectedOutlineLayer.setStyle(outlineStyle);
    }

    this.frichesGroup.clearLayers();
    if (viewName === 'friches') {
      this.renderFriches(friches, Boolean(activeFeature));
    }

    this.renatGroup.clearLayers();
    if (viewName === 'renaturer') {
      this.renderRenaturationZones(renatZones);
    }

    if (viewName === 'change' && this.map.getZoom() < 13) {
      if (activeFeature) {
        this.focusFeature(activeFeature, { isEpci, minZoomForAerial: true });
      } else {
        this.map.setView([48.987, 2.453], 14);
      }
    }

    this.updateLegend();
  }

  renderFriches(friches, zoomed = false) {
    this.frichesGroup.clearLayers();
    for (const f of friches) {
      if (!f.geometry || f.geometry.type !== 'Point') continue;
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties;
      const statutLow = (p.statut || '').toLowerCase();
      const fill = statutLow.includes('avec projet') ? '#0F766E'
        : statutLow.includes('reconvertie') ? '#0284C7'
        : '#E11D48';

      const marker = L.circleMarker([lat, lon], {
        pane: 'markersPane',
        radius: zoomed ? 8.5 : 5.5,
        color: '#FFFFFF',
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.95
      });

      const surfText = p.surface_ha ? `${formatFr(p.surface_ha, 2)} ha` : 'Surface non précisée';
      marker.bindPopup(`
        <div class="text-xs leading-snug max-w-[230px] text-slate-900">
          <div class="text-[10px] font-bold uppercase tracking-wide text-teal-800 mb-0.5">${p.source || 'Cartofriches (Cerema)'}</div>
          <div class="font-bold text-slate-950 mb-1">${p.nom}</div>
          <div><strong>Commune :</strong> ${p.commune || p.code_insee}</div>
          <div><strong>Type :</strong> ${p.type || 'Non précisé'}</div>
          <div><strong>Statut :</strong> ${p.statut || 'Non précisé'}</div>
          <div><strong>Surface :</strong> ${surfText}</div>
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
        radius: Math.max(95, Math.sqrt((z.surface_ha || 1) * 10000 / Math.PI)),
        color: '#0D9488',
        weight: 3,
        fillColor: '#14B8A6',
        fillOpacity: 0.42
      });
      circle.bindPopup(`
        <div class="text-xs leading-snug max-w-[240px] text-slate-900">
          <div class="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 mb-1">Exemple démonstratif</div>
          <div class="font-bold text-slate-950 mb-1">${z.nom}</div>
          <div><strong>Type :</strong> ${z.type}</div>
          <div><strong>Surface :</strong> ${formatFr(z.surface_ha, 1)} ha</div>
          <p class="text-[11px] text-slate-700 mt-1 mb-0">${z.note}</p>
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
        const isEpci = this.scaleMode === 'epci';
        const grades = isEpci
          ? [
              { label: '0 – 40 ha', color: '#F8FAFC' },
              { label: '40 – 100 ha', color: '#CCFBF1' },
              { label: '100 – 200 ha', color: '#5EEAD4' },
              { label: '200 – 350 ha', color: '#14B8A6' },
              { label: '350 – 600 ha', color: '#0F766E' },
              { label: '600 ha et +', color: '#0F172A' }
            ]
          : [
              { label: '0 – 1 ha (très faible)', color: '#F8FAFC' },
              { label: '1 – 5 ha', color: '#CCFBF1' },
              { label: '5 – 15 ha', color: '#5EEAD4' },
              { label: '15 – 30 ha', color: '#14B8A6' },
              { label: '30 – 50 ha', color: '#0F766E' },
              { label: '50 ha et + (très élevé)', color: '#0F172A' }
            ];
        const title = isEpci ? 'Consommé par EPCI (2011–2021)' : 'Consommé par commune (2011–2021)';
        div.innerHTML = `<div class="font-bold text-slate-950 mb-1.5">${title}</div>` +
          grades.map((g) => `<div class="flex items-center gap-2"><span style="background:${g.color};width:14px;height:14px;display:inline-block;border:1px solid #475569;border-radius:3px;"></span><span>${g.label}</span></div>`).join('');
      } else if (this.currentView === 'change') {
        div.innerHTML = `<div class="font-bold text-slate-950 mb-1">Photo aérienne Avant / Après</div>
          <div>Glissez la poignée au milieu de la carte pour comparer <strong>${this.historicalPeriod}</strong> et aujourd'hui.</div>`;
      } else if (this.currentView === 'friches') {
        div.innerHTML = `<div class="font-bold text-slate-950 mb-1.5">Friches (terrains à réutiliser)</div>
          <div class="flex items-center gap-2"><span style="background:#0F766E;width:12px;height:12px;border-radius:999px;display:inline-block;border:1.5px solid #0F172A;"></span><span>Projet en cours</span></div>
          <div class="flex items-center gap-2"><span style="background:#E11D48;width:12px;height:12px;border-radius:999px;display:inline-block;border:1.5px solid #0F172A;"></span><span>Terrain disponible / sans projet</span></div>
          <div class="flex items-center gap-2"><span style="background:#0284C7;width:12px;height:12px;border-radius:999px;display:inline-block;border:1.5px solid #0F172A;"></span><span>Déjà reconverti</span></div>`;
      } else {
        div.innerHTML = `<div class="font-bold text-slate-950 mb-1">Où remettre de la nature ?</div>
          <div class="flex items-center gap-2"><span style="background:#14B8A6;width:12px;height:12px;border-radius:999px;display:inline-block;border:1.5px solid #0F766E;"></span><span>Exemples à désimperméabiliser</span></div>` +
          (this.envContextEnabled
            ? `<div class="flex items-center gap-2 mt-1"><span style="background:rgba(244,63,94,0.35);width:12px;height:12px;border:1.5px dashed #E11D48;display:inline-block;"></span><span>Communes très bétonnées (≥ 70 %)</span></div>`
            : '');
      }
      return div;
    };
    this.legendControl.addTo(this.map);
  }
}
