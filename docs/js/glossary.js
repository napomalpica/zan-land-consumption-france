/**
 * Glossaire interactif en français clair pour l'accessibilité citoyenne (zéro jargon non expliqué).
 */

export const GLOSSARY = {
  ENAF: {
    titre: 'ENAF — Espaces Naturels, Agricoles et Forestiers',
    texte: 'Terres non urbanisées (champs, prairies, forêts, zones humides). Entre 2021 et 2031, la loi ZAN suit la « consommation d\'ENAF » via les Fichiers fonciers du Cerema, avec un objectif de réduction de 50 %.'
  },
  Friche: {
    titre: 'Friche (industrielle, commerciale ou d\'habitat)',
    texte: 'Terrain déjà bâti ou aménagé, aujourd\'hui inutilisé ou dégradé. Construire ou aménager sur une friche existante permet d\'accueillir logements ou emplois sans consommer de nouvelles terres agricoles ou naturelles.'
  },
  Artificialisation: {
    titre: 'Artificialisation nette (horizon 2050)',
    texte: 'Altération durable des fonctions écologiques d\'un sol (infiltration de l\'eau, biodiversité, stockage de carbone). À partir de 2031–2050, le ZAN se mesure en « solde net » grâce à l\'OCS GE de l\'IGN : toute surface artificialisée devra être compensée par une renaturation équivalente.'
  },
  Desimpermeabilisation: {
    titre: 'Désimperméabilisation & Renaturation',
    texte: 'Action de retirer le bitume ou le béton (parkings surdimensionnés, cours minérales) pour rendre au sol sa capacité à infiltrer l\'eau de pluie, stocker le carbone et rafraîchir le quartier.'
  },
  PLU: {
    titre: 'PLU / PLUi & SCoT',
    texte: 'Documents locaux qui fixent où l\'on peut construire : le PLU(i) (Plan Local d\'Urbanisme communal ou intercommunal) et le SCoT (Schéma de Cohérence Territoriale). Ils doivent intégrer les objectifs de sobriété foncière du ZAN.'
  },
  GarantieRurale: {
    titre: 'Garantie rurale (1 hectare minimum)',
    texte: 'Instaurée par la loi n° 2023-630 du 20 juillet 2023 : toute commune peu dense ou rurale couverte par un document d\'urbanisme dispose au minimum d\'un hectare de consommation d\'ENAF possible sur 2021–2031, même si son calcul à -50 % est inférieur.'
  },
  OCSGE: {
    titre: 'OCS GE — Occupation du Sol à Grande Échelle (IGN)',
    texte: 'Base cartographique nationale de référence produite par l\'IGN qui mesure précisément la couverture (imperméable, végétalisée) et l\'usage du sol. Elle sert au suivi de l\'artificialisation nette à l\'horizon 2050.'
  },
  EPCI: {
    titre: 'EPCI — Intercommunalité',
    texte: 'Regroupement officiel de communes voisines (Métropole, Communauté urbaine, Communauté d\'agglomération ou Communauté de communes) qui gèrent ensemble l\'urbanisme (PLUi) et répartissent le budget sol ZAN.'
  }
};

let activePopover = null;

function closePopover() {
  if (activePopover) {
    activePopover.remove();
    activePopover = null;
  }
}

function openPopover(termKey, anchorEl) {
  const entry = GLOSSARY[termKey];
  if (!entry) return;
  closePopover();

  const pop = document.createElement('div');
  pop.className = 'glossary-popover';
  pop.setAttribute('role', 'tooltip');
  pop.innerHTML = `
    <div class="flex items-start justify-between gap-2 mb-1">
      <strong class="text-[12px] text-emerald-300 leading-snug">${entry.titre}</strong>
      <button type="button" aria-label="Fermer" class="text-slate-400 hover:text-white text-xs leading-none px-1">&times;</button>
    </div>
    <p class="text-[11.5px] text-slate-200 m-0">${entry.texte}</p>
  `;
  pop.querySelector('button').addEventListener('click', closePopover);
  document.body.appendChild(pop);

  const rect = anchorEl.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let top = rect.bottom + 8;
  let left = rect.left;

  if (left + popRect.width > window.innerWidth - 12) {
    left = window.innerWidth - popRect.width - 12;
  }
  if (left < 12) left = 12;
  if (top + popRect.height > window.innerHeight - 12) {
    top = rect.top - popRect.height - 8;
  }
  if (top < 12) top = 12;

  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
  activePopover = pop;
}

/**
 * Active les infobulles interactives (survol bureau + clic mobile) sur tous les éléments [data-glossary].
 */
export function initGlossary(root = document) {
  root.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-glossary]');
    if (trigger) {
      e.preventDefault();
      e.stopPropagation();
      openPopover(trigger.dataset.glossary, trigger);
      return;
    }
    if (activePopover && !activePopover.contains(e.target)) {
      closePopover();
    }
  });

  root.addEventListener('mouseover', (e) => {
    const trigger = e.target.closest('[data-glossary]');
    if (trigger && window.matchMedia('(hover: hover)').matches) {
      openPopover(trigger.dataset.glossary, trigger);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
  });
}
