*Read the [English version below](#english-version)*

# Observatoire ZAN — Île-de-France (Application publique & pipeline PostGIS / Python)

**Application web ouverte (100 % en français, accessible sans installation) :**  
👉 **[napomalpica.github.io/zan-land-consumption-france](https://napomalpica.github.io/zan-land-consumption-france/)**

Ce projet combine une **plateforme cartographique interactive grand public** pour comprendre et suivre l'objectif **ZAN (*Zéro Artificialisation Nette*)** dans les **1 266 communes d'Île-de-France**, et un flux technique reproductible en **Python (GeoPandas)** + **PostgreSQL / PostGIS** basé sur les données ouvertes françaises (Cerema, IGN, DGFiP).

[![Aperçu de l'Observatoire ZAN Île-de-France](assets/observatoire_zan_preview.png)](https://napomalpica.github.io/zan-land-consumption-france/)

### Comment fonctionne l'architecture (en un coup d'œil)

```mermaid
flowchart LR
    A["Données ouvertes<br/>Cerema · Cartofriches · IGN"] --> B["Python / GeoPandas<br/>Nettoyage EPSG:2154"]
    B --> C["PostgreSQL / PostGIS<br/>&amp; GeoPackage QGIS"]
    B --> D["Observatoire Web Public<br/>Leaflet · IGN Swipe · Simulateur"]
```

![Comparateur aérien IGN Avant / Après sur Gonesse](assets/observatoire_zan_swipe.png)

---

## Ce que permet la plateforme web

Conçue à la fois pour les citoyens (*Mode Citoyen*) et les techniciens ou élus (*Mode Expert*) :

* **Recherche libre en France :** recherche par commune ou par adresse (`api-adresse.data.gouv.fr` + `geo.api.gouv.fr`), avec accès direct à **3 communes pilotes contrastées** en Île-de-France :
  * **Saint-Denis (`93066`)** — commune urbaine dense, très artificialisée, avec 29 friches officielles *Cartofriches*.
  * **Gonesse (`95277`)** — commune périurbaine en croissance (`37,09 ha` consommés en 2011–2021, 8 friches *Cartofriches*).
  * **Châteaufort (`78143`)** — commune rurale (`0,43 ha` en 2011–2021) illustrant la **garantie rurale d'1 hectare minimum** (loi du 20 juillet 2023).
* **4 vues guidées (sans jargon non expliqué, avec glossaire interactif) :**
  1. **Ce qui a changé :** comparateur aérien **Avant / Après** (curseur glissant) entre les orthophotos historiques IGN (`2011–2015` ou `2006–2010`) et l'orthophoto actuelle via la **Géoplateforme IGN**.
  2. **Notre budget sol 2031 :** jauge compte à rebours 2031, équivalences concrètes (terrains de football FIFA à `0,714 ha`, m² par habitant, volume d'eau de pluie non infiltré pour une pluie forte de `30 mm` ≈ `300 m³/ha`), répartition par usage et comparateur équitable (département et même typologie).
  3. **Où reconstruire ?** 1 002 friches officielles **Cartofriches (Cerema)** géolocalisées en Île-de-France.
  4. **Où renaturer ?** zones démonstratives de désimperméabilisation sur les communes pilotes + couche de contexte environnemental (communes fortement imperméabilisées OCS GE ≥ 70 %).
* **Simulateur « Et si on faisait autrement ? » :** 3 curseurs temps réel (*construire sur ENAF*, *réhabiliter une friche*, *désimperméabiliser / renaturer*) recalculant instantanément le bilan net 2021–2031 et la marge restante.
* **Mode Expert :** courbe annuelle 2011–2021 par usage, import local de fichiers **CSV Cerema** ou **GeoJSON Cartofriches** directement dans le navigateur, exports **CSV / GeoJSON** et **Fiche Commune imprimable sur 1 page (PDF)**.

---

## Cadre réglementaire et transparence des données

* **2021–2031 — Consommation d'ENAF :** suivie à partir des **Fichiers fonciers (Cerema / DGFiP)** sous la Loi *Climat et Résilience* n° 2021-1104 du 22 août 2021 (objectif -50 % par rapport à 2011–2021) et la Loi n° 2023-630 du 20 juillet 2023 (**garantie rurale de 1 ha**).
* **Horizon 2050 — Artificialisation nette :** suivie en solde net à partir de l'**OCS GE (IGN)**.
* **Chiffres clés Île-de-France (2011–2021, Cerema) :** **9 880,3 ha** d'ENAF consommés (48,3 % activité économique, 40,6 % habitat) → enveloppe régionale de référence **4 940,1 ha** pour 2021–2031.

![Evolución anual y margen ZAN por departamento](assets/idf_zan_trends_and_budget.png)

---

## Brancher vos propres fichiers Cerema / Cartofriches

1. **Depuis l'interface web (sans code) :** passez en **Mode Expert** puis utilisez le bouton *« Choisir un CSV Cerema ou un GeoJSON... »* pour charger un millésime plus récent (`obs-artif-conso-com` de `artificialisation.developpement-durable.gouv.fr`) ou votre propre export `cartofriches.geojson`. Tout reste traité localement dans le navigateur.
2. **En local (Python + PostGIS) :**
   ```bash
   pip install -r requirements.txt
   python src/build_zan_idf.py
   ```
   Puis, pour charger dans PostgreSQL / PostGIS (`EPSG:2154`) :
   ```bash
   psql -d <votre_base> -f sql/01_schema_postgis.sql
   ogr2ogr -f "PostgreSQL" PG:"dbname=<votre_base>" data/processed/idf_zan_communes.gpkg -nln zan_idf.communes_zan -append
   psql -d <votre_base> -f sql/02_zan_spatial_indicators.sql
   ```

---

## Structure du dépôt

```text
zan-land-consumption-france/
├── docs/                                    # Application web statique (GitHub Pages)
│   ├── index.html                           # Interface 100 % français (Citoyen / Expert + impression 1 page)
│   ├── css/styles.css                       # Styles responsives, swipe Avant/Après et @media print
│   ├── js/
│   │   ├── zanMetrics.js                    # Calculs ZAN, garantie rurale 1 ha, équivalences & simulateur
│   │   ├── glossary.js                      # Glossaire interactif sans jargon
│   │   ├── dataService.js                   # Chargement données officielles, APIs publiques & import/export
│   │   ├── mapEngine.js                     # Leaflet + Géoplateforme IGN WMTS + comparateur swipe
│   │   ├── charts.js                        # Graphiques Chart.js (usages, comparateur, trajectoire annuelle)
│   │   └── app.js                           # Contrôleur principal UI
│   └── data/
│       ├── idf_zan_communes.geojson         # 1 266 communes IDF (Cerema 2011–2021 + OCS GE 2021)
│       ├── cartofriches_idf.geojson         # 1 002 friches officielles Cerema Cartofriches (IDF)
│       └── demo_communes.json               # 3 communes pilotes contrastées + zones démonstratives
├── data/
│   ├── raw/                                 # CSV officiels Cerema & OCS GE filtrés sur l'Île-de-France
│   └── processed/                           # CSV propre + GeoPackage EPSG:2154 pour QGIS / PostGIS
├── sql/
│   ├── 01_schema_postgis.sql                # Schéma spatial EPSG:2154 + index GiST
│   └── 02_zan_spatial_indicators.sql        # Requêtes départementales, EPCI et voisinage (ST_Touches)
├── src/build_zan_idf.py                     # Pipeline Python (GeoPandas)
└── assets/                                  # Cartes et graphiques statiques
```

---

<a name="english-version"></a>

# ZAN Observatory — Île-de-France (Public Web Platform & PostGIS / Python Pipeline)

**Live public web app (in French, open to everyone, no setup required):**  
👉 **[napomalpica.github.io/zan-land-consumption-france](https://napomalpica.github.io/zan-land-consumption-france/)**

This project pairs a **public citizen- and planner-facing web mapping platform** for France's **ZAN (*Zéro Artificialisation Nette*)** framework across **1,266 communes in Île-de-France** with a reproducible **Python (GeoPandas)** and **PostgreSQL / PostGIS** pipeline built on official French open data (Cerema, IGN Géoplateforme, DGFiP).

### Highlights
- **Real official datasets:** 1,266 Île-de-France communes (Cerema 2011–2021 annual NAF consumption + OCS GE 2021 artificialisation share) and **1,002 real Cartofriches brownfield sites** (Cerema), plus 3 contrasted pilot communes (**Saint-Denis**, **Gonesse**, **Châteaufort** illustrating the 1 ha rural guarantee).
- **4 guided map views:** IGN Géoplateforme **Before / After orthophoto swipe** (`2011–2015` / `2006–2010` vs. current), **2031 Land Budget** (with FIFA pitch, m²/inhabitant, and 30 mm stormwater runoff equivalences), **Brownfields (Cartofriches)**, and **Renaturation & environmental context**.
- **Interactive « What if? » simulator**, **Citizen vs. Expert mode**, local Cerema CSV / Cartofriches GeoJSON browser import, CSV/GeoJSON exports, and a 1-page printable PDF commune sheet.
- **Spatial SQL & QGIS outputs:** ready-to-use `EPSG:2154` GeoPackage (`data/processed/idf_zan_communes.gpkg`) and PostGIS SQL scripts (`sql/`).
