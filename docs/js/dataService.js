/**
 * Service de données : chargement des jeux officiels Île-de-France (Cerema + OCS GE + Cartofriches),
 * des 3 communes pilotes (demo_communes.json), recherche via APIs publiques françaises
 * (api-adresse.data.gouv.fr, geo.api.gouv.fr), import local (CSV Cerema / GeoJSON) et exports.
 */

const YEARS_11_21 = [
  ['11', '12'], ['12', '13'], ['13', '14'], ['14', '15'], ['15', '16'],
  ['16', '17'], ['17', '18'], ['18', '19'], ['19', '20'], ['20', '21']
];

export class DataService {
  constructor() {
    this.communes = [];           // GeoJSON Features (1 266 communes IDF)
    this.communesByCode = new Map();
    this.epcis = [];              // GeoJSON Features (52 EPCI IDF dissous)
    this.epcisByName = new Map();
    this.friches = [];            // GeoJSON Point Features (Cartofriches)
    this.demoMeta = null;
    this.pilots = [];
    this.pilotsByCode = new Map();
    this.depAverages = new Map();
    this.typoAverages = new Map();
    this.sourceStatus = {
      type: 'official_idf',
      label: 'Données officielles Cerema (2011–2021) + OCS GE (2021) + Cartofriches · Île-de-France',
      importedConsoCount: 0,
      importedFrichesCount: 0
    };
  }

  async init() {
    const [comRes, epciRes, fricheRes, demoRes] = await Promise.all([
      fetch('data/idf_zan_communes.geojson'),
      fetch('data/idf_zan_epci.geojson'),
      fetch('data/cartofriches_idf.geojson'),
      fetch('data/demo_communes.json')
    ]);
    if (!comRes.ok) throw new Error('Impossible de charger idf_zan_communes.geojson');
    if (!epciRes.ok) throw new Error('Impossible de charger idf_zan_epci.geojson');
    if (!fricheRes.ok) throw new Error('Impossible de charger cartofriches_idf.geojson');
    if (!demoRes.ok) throw new Error('Impossible de charger demo_communes.json');

    const [comData, epciData, fricheData, demoData] = await Promise.all([
      comRes.json(),
      epciRes.json(),
      fricheRes.json(),
      demoRes.json()
    ]);

    this.communes = comData.features || [];
    this.communesByCode.clear();
    for (const feat of this.communes) {
      this.communesByCode.set(feat.properties.code_insee, feat);
    }

    this.epcis = (epciData.features || []).sort((a, b) =>
      (a.properties.epci_nom || '').localeCompare(b.properties.epci_nom || '', 'fr')
    );
    this.epcisByName.clear();
    for (const feat of this.epcis) {
      this.epcisByName.set(feat.properties.epci_nom, feat);
    }

    this.friches = fricheData.features || [];
    this.demoMeta = demoData.meta || {};
    this.pilots = demoData.communes_pilotes || [];
    this.pilotsByCode.clear();
    for (const p of this.pilots) {
      this.pilotsByCode.set(p.code_insee, p);
    }

    this.recomputeAverages();
  }

  getEpciFeature(epciNom) {
    return this.epcisByName.get(epciNom) || null;
  }

  getEpcisByType(epciType) {
    if (!epciType || epciType === 'ALL') return this.epcis;
    return this.epcis.filter((f) => f.properties.epci_type === epciType);
  }

  getFrichesForEpci(epciNom) {
    const codes = new Set(
      this.communes.filter((f) => f.properties.epci_nom === epciNom).map((f) => f.properties.code_insee)
    );
    return this.friches.filter((f) => codes.has(f.properties.code_insee));
  }

  recomputeAverages() {
    const depBuckets = new Map();
    const typoBuckets = new Map();

    for (const f of this.communes) {
      const p = f.properties;
      const conso = Number(p.conso_11_21_ha) || 0;
      const dep = p.code_dep || 'NC';
      const typo = p.typologie || 'periurbaine';

      if (!depBuckets.has(dep)) depBuckets.set(dep, { sum: 0, count: 0, nom: p.nom_dep || dep });
      const db = depBuckets.get(dep);
      db.sum += conso;
      db.count += 1;

      if (!typoBuckets.has(typo)) typoBuckets.set(typo, { sum: 0, count: 0 });
      const tb = typoBuckets.get(typo);
      tb.sum += conso;
      tb.count += 1;
    }

    this.depAverages.clear();
    for (const [dep, b] of depBuckets.entries()) {
      this.depAverages.set(dep, { nom: b.nom, moyenneHa: Number((b.sum / b.count).toFixed(2)) });
    }

    this.typoAverages.clear();
    for (const [typo, b] of typoBuckets.entries()) {
      this.typoAverages.set(typo, Number((b.sum / b.count).toFixed(2)));
    }
  }

  getCommune(codeInsee) {
    return this.communesByCode.get(String(codeInsee).padStart(5, '0')) || null;
  }

  getPilot(codeInsee) {
    return this.pilotsByCode.get(String(codeInsee).padStart(5, '0')) || null;
  }

  getFrichesForCommune(codeInsee) {
    const code = String(codeInsee).padStart(5, '0');
    return this.friches.filter((f) => f.properties.code_insee === code);
  }

  /**
   * Calcule le bilan consolidé d'une intercommunalité (EPCI) à partir des communes chargées.
   */
  getEpciSummary(epciNom) {
    if (!epciNom) return null;
    const members = this.communes.filter((f) => f.properties.epci_nom === epciNom);
    if (members.length === 0) return null;
    const totalConso = members.reduce((s, f) => s + (Number(f.properties.conso_11_21_ha) || 0), 0);
    const totalPop = members.reduce((s, f) => s + (Number(f.properties.pop_2018) || 0), 0);
    return {
      epciNom,
      nbCommunes: members.length,
      conso1121Ha: Number(totalConso.toFixed(1)),
      enveloppe2031Ha: Number((totalConso * 0.5).toFixed(1)),
      pop2018: totalPop,
      features: members
    };
  }

  /**
   * Interroge en direct l'API publique officielle Géorisques (Ministère de la Transition écologique)
   * pour savoir si la commune est concernée par un risque d'inondation / ruissellement.
   */
  async fetchGeorisquesFloodRisks(codeInsee) {
    const code = String(codeInsee).padStart(5, '0');
    if (!this._riskCache) this._riskCache = new Map();
    if (this._riskCache.has(code)) return this._riskCache.get(code);

    try {
      const url = `https://georisques.gouv.fr/api/v1/gaspar/risques?code_insee=${encodeURIComponent(code)}`;
      const res = await fetch(url);
      if (!res.ok) return { available: false, risks: [], hasFlood: false };
      const json = await res.json();
      const raw = json?.data?.[0]?.risques_detail || [];
      const labels = [...new Set(raw.map((r) => r.libelle_risque_long).filter(Boolean))];
      const floodLabels = labels.filter((l) => /inondation|crue|ruissellement|nappe|submersion/i.test(l));
      const result = {
        available: true,
        hasFlood: floodLabels.length > 0,
        floodLabels: floodLabels.slice(0, 4),
        totalRisks: labels.length
      };
      this._riskCache.set(code, result);
      return result;
    } catch {
      return { available: false, risks: [], hasFlood: false };
    }
  }

  getRegionalSummary() {
    const totalConso = this.communes.reduce((s, f) => s + (Number(f.properties.conso_11_21_ha) || 0), 0);
    const totalHab = this.communes.reduce((s, f) => s + (Number(f.properties.conso_hab_11_21_ha) || 0), 0);
    const totalAct = this.communes.reduce((s, f) => s + (Number(f.properties.conso_act_11_21_ha) || 0), 0);
    const totalPop = this.communes.reduce((s, f) => s + (Number(f.properties.pop_2018) || 0), 0);
    const totalSurf = this.communes.reduce((s, f) => s + (Number(f.properties.surface_km2) || 0), 0);
    const artifWeighted = this.communes.reduce(
      (s, f) => s + (Number(f.properties.artif_ocsge_2021_pct) || 0) * (Number(f.properties.surface_km2) || 0),
      0
    );

    const annTot = Array(10).fill(0);
    const annHab = Array(10).fill(0);
    const annAct = Array(10).fill(0);
    for (const f of this.communes) {
      const p = f.properties;
      if (Array.isArray(p.ann_tot) && p.ann_tot.length === 10) {
        for (let i = 0; i < 10; i += 1) {
          annTot[i] += Number(p.ann_tot[i]) || 0;
          annHab[i] += Number(p.ann_hab?.[i]) || 0;
          annAct[i] += Number(p.ann_act?.[i]) || 0;
        }
      }
    }

    return {
      isRegional: true,
      code_insee: 'IDF',
      nom_commune: 'Île-de-France',
      code_dep: '11',
      nom_dep: 'Région Île-de-France',
      epci_nom: `${this.communes.length.toLocaleString('fr-FR')} communes`,
      typologie: 'periurbaine',
      pop_2018: totalPop,
      surface_km2: Number(totalSurf.toFixed(1)),
      conso_11_21_ha: Number(totalConso.toFixed(1)),
      conso_hab_11_21_ha: Number(totalHab.toFixed(1)),
      conso_act_11_21_ha: Number(totalAct.toFixed(1)),
      conso_mix_11_21_ha: Number(Math.max(0, totalConso - totalHab - totalAct).toFixed(1)),
      budget_zan_21_31_ha: Number((totalConso * 0.5).toFixed(1)),
      artif_ocsge_2021_pct: totalSurf > 0 ? Number((artifWeighted / totalSurf).toFixed(1)) : 0,
      ann_tot: annTot.map((v) => Number(v.toFixed(1))),
      ann_hab: annHab.map((v) => Number(v.toFixed(1))),
      ann_act: annAct.map((v) => Number(v.toFixed(1))),
      conso_21_24_ha: null
    };
  }

  /**
   * Recherche locale instantanée dans les 1 266 communes d'Île-de-France.
   */
  searchLocalCommunes(query, limit = 8) {
    const q = query.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (q.length < 2) return [];
    const results = [];
    for (const f of this.communes) {
      const p = f.properties;
      const norm = (p.nom_commune || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (norm.includes(q) || (p.code_insee || '').startsWith(q)) {
        results.push({
          source: 'idf',
          code_insee: p.code_insee,
          label: `${p.nom_commune} (${p.code_dep})`,
          sublabel: `INSEE ${p.code_insee} · ${p.conso_11_21_ha} ha (2011–2021)`,
          feature: f
        });
      }
      if (results.length >= limit) break;
    }
    return results;
  }

  /**
   * Recherche nationale en direct via api-adresse.data.gouv.fr (adresses & communes en France).
   */
  async searchFrenchAddressApi(query, limit = 5) {
    const q = query.trim();
    if (q.length < 3) return [];
    try {
      const url = `https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(q)}&limit=${limit}`;
      const res = await fetch(url);
      if (!res.ok) return [];
      const data = await res.json();
      return (data.features || []).map((feat) => {
        const p = feat.properties || {};
        const [lon, lat] = feat.geometry?.coordinates || [null, null];
        return {
          source: 'ban',
          code_insee: p.citycode || '',
          label: p.label || p.name || q,
          sublabel: `${p.postcode || ''} ${p.city || ''} · API Adresse`.trim(),
          coords: lat && lon ? [lat, lon] : null
        };
      });
    } catch {
      return [];
    }
  }

  /**
   * Récupère dynamiquement le contour officiel d'une commune hors Île-de-France via geo.api.gouv.fr.
   */
  async fetchExternalCommune(codeInsee) {
    const code = String(codeInsee).padStart(5, '0');
    const url = `https://geo.api.gouv.fr/communes/${encodeURIComponent(code)}?fields=nom,code,codeDepartement,population,surface,contour&format=geojson&geometry=contour`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const feat = await res.json();
    const p = feat.properties || {};
    const surfKm2 = p.surface ? Number((p.surface / 100).toFixed(2)) : null;
    const pop = Number(p.population) || 0;
    const dens = surfKm2 ? pop / Math.max(surfKm2, 0.1) : 0;
    const typo = dens >= 2500 ? 'urbaine_dense' : (pop < 2000 && dens < 300 ? 'rurale' : 'periurbaine');

    return {
      type: 'Feature',
      geometry: feat.geometry,
      properties: {
        code_insee: p.code || code,
        nom_commune: p.nom || code,
        code_dep: p.codeDepartement || code.slice(0, 2),
        nom_dep: `Département ${p.codeDepartement || code.slice(0, 2)}`,
        epci_nom: 'Hors jeu préchargé Île-de-France',
        typologie: typo,
        pop_2018: pop,
        surface_km2: surfKm2,
        conso_11_21_ha: null,
        conso_hab_11_21_ha: null,
        conso_act_11_21_ha: null,
        conso_mix_11_21_ha: null,
        budget_zan_21_31_ha: null,
        artif_ocsge_2021_pct: null,
        conso_21_24_ha: null,
        isExternal: true
      }
    };
  }

  /**
   * Import local d'un fichier CSV Cerema (Mode Expert) pour mettre à jour les communes.
   */
  importCeremaCsvText(csvText, fileName) {
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error('Fichier CSV vide ou invalide.');
    const delim = lines[0].includes(';') ? ';' : ',';
    const parseLine = (line) => line.split(delim).map((v) => v.trim().replace(/^"|"$/g, ''));
    const headers = parseLine(lines[0]).map((h) => h.toLowerCase());

    const idxCode = headers.findIndex((h) => ['idcom', 'code_insee', 'commune_code', 'insee'].includes(h));
    if (idxCode === -1) {
      throw new Error('Colonne code INSEE introuvable (attendu : idcom ou code_insee).');
    }

    const idxConsoHa = headers.findIndex((h) => ['conso_11_21_ha', 'conso_enaf_11_21_ha'].includes(h));
    const idxConso2124 = headers.findIndex((h) => ['conso_21_24_ha', 'conso_21_23_ha', 'naf21art24', 'naf21art23'].includes(h));
    const hasRawCerema = headers.includes('naf11art12');

    let updated = 0;
    for (let i = 1; i < lines.length; i += 1) {
      const row = parseLine(lines[i]);
      const code = (row[idxCode] || '').padStart(5, '0');
      const feat = this.communesByCode.get(code);
      if (!feat) continue;

      const p = feat.properties;
      if (hasRawCerema) {
        let sumTot = 0;
        let sumHab = 0;
        let sumAct = 0;
        const annTot = [];
        const annHab = [];
        const annAct = [];
        for (const [y1, y2] of YEARS_11_21) {
          const tVal = (parseFloat(row[headers.indexOf(`naf${y1}art${y2}`)]) || 0) / 10000;
          const hVal = (parseFloat(row[headers.indexOf(`art${y1}hab${y2}`)]) || 0) / 10000;
          const aVal = (parseFloat(row[headers.indexOf(`art${y1}act${y2}`)]) || 0) / 10000;
          sumTot += tVal;
          sumHab += hVal;
          sumAct += aVal;
          annTot.push(Number(tVal.toFixed(2)));
          annHab.push(Number(hVal.toFixed(2)));
          annAct.push(Number(aVal.toFixed(2)));
        }
        p.conso_11_21_ha = Number(sumTot.toFixed(2));
        p.conso_hab_11_21_ha = Number(sumHab.toFixed(2));
        p.conso_act_11_21_ha = Number(sumAct.toFixed(2));
        p.conso_mix_11_21_ha = Number(Math.max(0, sumTot - sumHab - sumAct).toFixed(2));
        p.budget_zan_21_31_ha = Number((sumTot * 0.5).toFixed(2));
        p.ann_tot = annTot;
        p.ann_hab = annHab;
        p.ann_act = annAct;
      } else if (idxConsoHa !== -1) {
        const val = parseFloat(row[idxConsoHa].replace(',', '.'));
        if (!Number.isNaN(val)) {
          p.conso_11_21_ha = Number(val.toFixed(2));
          p.budget_zan_21_31_ha = Number((val * 0.5).toFixed(2));
        }
      }

      if (idxConso2124 !== -1) {
        const raw2124 = parseFloat(row[idxConso2124].replace(',', '.'));
        if (!Number.isNaN(raw2124)) {
          const isM2 = headers[idxConso2124].startsWith('naf');
          p.conso_21_24_ha = Number((isM2 ? raw2124 / 10000 : raw2124).toFixed(2));
        }
      }
      updated += 1;
    }

    this.recomputeAverages();
    this.sourceStatus = {
      type: 'imported',
      label: `Fichier CSV importé : ${fileName} (${updated} communes mises à jour)`,
      importedConsoCount: updated,
      importedFrichesCount: this.sourceStatus.importedFrichesCount
    };
    return updated;
  }

  /**
   * Import local d'un GeoJSON Cartofriches (Mode Expert).
   */
  importFrichesGeoJsonText(jsonText, fileName) {
    const parsed = JSON.parse(jsonText);
    const features = parsed.features || [];
    if (!Array.isArray(features) || features.length === 0) {
      throw new Error('GeoJSON sans entités exploitables.');
    }
    const normalized = features
      .filter((f) => f.geometry)
      .map((f) => {
        const p = f.properties || {};
        return {
          type: 'Feature',
          geometry: f.geometry,
          properties: {
            site_id: p.site_id || p.id || '',
            nom: p.nom || p.site_nom || 'Friche importée',
            type: p.type || p.site_type || 'non précisé',
            statut: p.statut || p.site_statut || 'friche importée',
            surface_ha: p.surface_ha ?? (p.unite_fonciere_surface ? Number((p.unite_fonciere_surface / 10000).toFixed(2)) : null),
            code_insee: String(p.code_insee || p.comm_insee || '').padStart(5, '0'),
            commune: p.commune || p.comm_nom || '',
            source: `Import local (${fileName})`
          }
        };
      });

    this.friches = normalized;
    this.sourceStatus = {
      type: 'imported',
      label: `GeoJSON Cartofriches importé : ${fileName} (${normalized.length} sites)`,
      importedConsoCount: this.sourceStatus.importedConsoCount,
      importedFrichesCount: normalized.length
    };
    return normalized.length;
  }

  exportCommunesCsv(targetFeature = null) {
    const list = targetFeature ? [targetFeature] : this.communes;
    const cols = [
      'code_insee', 'nom_commune', 'code_dep', 'nom_dep', 'epci_nom', 'typologie',
      'pop_2018', 'surface_km2', 'conso_11_21_ha', 'conso_hab_11_21_ha',
      'conso_act_11_21_ha', 'conso_mix_11_21_ha', 'budget_zan_21_31_ha', 'artif_ocsge_2021_pct'
    ];
    const lines = [cols.join(';')];
    for (const f of list) {
      const p = f.properties;
      lines.push(cols.map((c) => {
        const v = p[c] ?? '';
        return typeof v === 'string' && v.includes(';') ? `"${v.replace(/"/g, '""')}"` : v;
      }).join(';'));
    }
    return lines.join('\n');
  }

  exportGeoJson(targetFeature = null) {
    const features = targetFeature ? [targetFeature] : this.communes;
    return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
  }
}
