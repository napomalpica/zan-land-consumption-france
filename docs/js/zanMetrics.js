/**
 * Module de calculs scientifiques et réglementaires ZAN (Zéro Artificialisation Nette).
 * Cadre légal :
 * - Loi n° 2021-1104 du 22 août 2021 (Climat et Résilience) : réduction de 50 % de la
 *   consommation d'ENAF sur 2021–2031 par rapport à 2011–2021, puis ZAN en 2050.
 * - Loi n° 2023-630 du 20 juillet 2023 : garantie rurale d'un minimum de 1 ha pour les
 *   communes peu denses / rurales couvertes par un document d'urbanisme.
 */

export const FIFA_PITCH_HA = 0.714; // Terrain réglementaire FIFA : 105 m x 68 m = 7 140 m² = 0,714 ha
export const RUNOFF_M3_PER_HA_30MM = 300; // 1 ha = 10 000 m² x 0,03 m (pluie de 30 mm) = 300 m³
export const RURAL_GUARANTEE_HA = 1.0;

export const ANNUAL_LABELS_11_21 = [
  '2011–12', '2012–13', '2013–14', '2014–15', '2015–16',
  '2016–17', '2017–18', '2018–19', '2019–20', '2020–21'
];

/**
 * Formate un nombre au format français (espace insécable + virgule).
 * @param {number|null|undefined} value
 * @param {number} decimals
 * @returns {string}
 */
export function formatFr(value, decimals = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  return Number(value).toLocaleString('fr-FR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

/**
 * Retourne le libellé lisible d'une typologie communale.
 * @param {string} code
 * @returns {string}
 */
export function typologyLabel(code) {
  const map = {
    urbaine_dense: 'Urbaine dense',
    periurbaine: 'Périurbaine',
    rurale: 'Rurale'
  };
  return map[code] || 'Territoire francilien';
}

/**
 * Calcule le plafond de consommation d'ENAF 2021–2031 et l'applicabilité de la garantie rurale.
 * @param {number} conso1121Ha Consommation d'ENAF officielle 2011–2021 (ha)
 * @param {string} typologie 'urbaine_dense' | 'periurbaine' | 'rurale'
 * @returns {{brut50Ha: number, garantieRuraleApplicable: boolean, enveloppe2031Ha: number}}
 */
export function computeZanBudget(conso1121Ha, typologie) {
  const ref = Math.max(0, Number(conso1121Ha) || 0);
  const brut50Ha = Number((ref * 0.5).toFixed(2));
  const garantieRuraleApplicable = typologie === 'rurale' && brut50Ha < RURAL_GUARANTEE_HA;
  const enveloppe2031Ha = garantieRuraleApplicable ? RURAL_GUARANTEE_HA : brut50Ha;
  return { brut50Ha, garantieRuraleApplicable, enveloppe2031Ha };
}

/**
 * Calcule les équivalences citoyennes concrètes pour une surface consommée en hectares.
 * Hypothèse hydrologique explicite : pluie intense de 30 mm sur une surface totalement
 * imperméabilisée (coefficient de ruissellement = 1,0 ; 1 ha -> 300 m³ non infiltrés).
 * @param {number} surfaceHa Surface en hectares
 * @param {number} population Population communale (INSEE)
 * @returns {{terrainsFoot: number, m2ParHabitant: number|null, eauPluie30mmM3: number}}
 */
export function computeTangibleEquivalences(surfaceHa, population) {
  const ha = Math.max(0, Number(surfaceHa) || 0);
  const pop = Number(population) || 0;
  const terrainsFoot = Number((ha / FIFA_PITCH_HA).toFixed(1));
  const m2ParHabitant = pop > 0 ? Number(((ha * 10000) / pop).toFixed(1)) : null;
  const eauPluie30mmM3 = Math.round(ha * RUNOFF_M3_PER_HA_30MM);
  return { terrainsFoot, m2ParHabitant, eauPluie30mmM3 };
}

/**
 * Évalue un scénario dans le simulateur « Et si on faisait autrement ? ».
 * - Construire sur ENAF consomme le budget 2021–2031.
 * - Réhabiliter une friche ajoute de la surface aménagée sans consommer d'ENAF.
 * - Désimperméabiliser / renaturer compense le bilan net (logique artificialisation nette).
 * @param {{
 *   enveloppe2031Ha: number,
 *   consoRealiseeHa?: number,
 *   construireEnafHa: number,
 *   rehabiliterFricheHa: number,
 *   renaturerHa: number
 * }} params
 */
export function runAlternativeSimulator(params) {
  const enveloppe = Math.max(0, Number(params.enveloppe2031Ha) || 0);
  const realisee = Math.max(0, Number(params.consoRealiseeHa) || 0);
  const enaf = Math.max(0, Number(params.construireEnafHa) || 0);
  const friche = Math.max(0, Number(params.rehabiliterFricheHa) || 0);
  const renat = Math.max(0, Number(params.renaturerHa) || 0);

  const consoBruteEnaf = realisee + enaf;
  const bilanNetProjete = Math.max(0, consoBruteEnaf - renat);
  const margeRestante = enveloppe - bilanNetProjete;
  const surfaceTotaleAmenagee = enaf + friche;
  const ratioUtilisation = enveloppe > 0 ? (bilanNetProjete / enveloppe) * 100 : (bilanNetProjete > 0 ? 150 : 0);

  let statut = 'ok';
  let statutLabel = 'Trajectoire respectée';
  if (margeRestante < 0) {
    statut = 'depassement';
    statutLabel = 'Dépassement de l\'enveloppe 2031';
  } else if (ratioUtilisation >= 75) {
    statut = 'vigilance';
    statutLabel = 'Vigilance : marge réduite';
  }

  return {
    consoBruteEnaf: Number(consoBruteEnaf.toFixed(2)),
    bilanNetProjete: Number(bilanNetProjete.toFixed(2)),
    margeRestante: Number(margeRestante.toFixed(2)),
    surfaceTotaleAmenagee: Number(surfaceTotaleAmenagee.toFixed(2)),
    ratioUtilisation: Number(ratioUtilisation.toFixed(1)),
    terrainsFootNet: Number((bilanNetProjete / FIFA_PITCH_HA).toFixed(1)),
    eauInfiltreeRenatM3: Math.round(renat * RUNOFF_M3_PER_HA_30MM),
    statut,
    statutLabel
  };
}
