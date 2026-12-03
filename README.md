*Read the [English version below](#english-version)*

# Análisis de consumo de suelo y trayectoria ZAN en Île-de-France

**Visor público interactivo (abierto a cualquier ciudadano, sin instalar nada):**  
👉 **[napomalpica.github.io/zan-land-consumption-france](https://napomalpica.github.io/zan-land-consumption-france/)** *(FR / EN / ES)*

Este repositorio combina una **herramienta web pública** para consultar el balance de consumo de suelo de cualquiera de las **1.266 comunas de Île-de-France** y el flujo técnico reproducible en **Python (GeoPandas)** y **PostgreSQL / PostGIS** que la alimenta bajo la ley francesa **ZAN (*Zéro Artificialisation Nette*)**.

La idea del proyecto es doble: por un lado, ofrecer un mapa claro y abierto para que cualquier vecino, técnico o municipio pueda ver cuántas hectáreas de suelo natural, agrícola o forestal se consumieron en su comuna entre 2011 y 2021 y cuál es su margen para 2021–2031; por otro, dejar los datos limpios en `EPSG:2154` (Lambert-93), el GeoPackage para QGIS y las consultas PostGIS disponibles para cualquiera.

![Mapa de artificialización y consumo NAF en Île-de-France](assets/idf_zan_map_communes.png)

---

## ¿Qué es el ZAN y qué se calcula aquí?

La ley francesa *Climat et Résilience* (2021) fija el objetivo de llegar al **Zéro Artificialisation Nette** en 2050. Como paso intermedio, entre **2021 y 2031** los territorios deben reducir a la mitad (**-50%**) el consumo de suelo natural, agrícola y forestal respecto a la década de referencia **2011–2021**.

En este análisis se calculan cuatro cosas por comuna, departamento y EPCI:
1. **Consumo de referencia (2011–2021, ha):** hectáreas de suelo NAF consumidas en diez años, separadas por uso (vivienda / *habitat*, actividad económica / *activité* y mixto).
2. **Margen ZAN 2021–2031 (ha):** el 50% del consumo de la década anterior.
3. **Nivel de artificialización actual (OCS GE 2021, %):** porcentaje de la superficie comunal ya artificializada.
4. **Relación espacial entre vecinos (PostGIS):** consulta con `ST_Touches` para ver si las comunas que más suelo consumen forman corredores de expansión con sus vecinas.

---

## Resultados principales (Île-de-France, 2011–2021)

* **Total regional consumido (2011–2021):** **9.880,3 ha** → el margen regional de referencia para 2021–2031 (-50%) queda en **4.940,1 ha**.
* **Peso de la actividad económica:** a diferencia de muchas regiones rurales de Francia donde predomina la vivienda, en Île-de-France la **actividad económica** concentra el **48,3%** del suelo consumido, frente al **40,6%** destinado a **vivienda**.
* **Concentración en la *Grande Couronne*:** **Seine-et-Marne (77)** suma **4.539,2 ha** (casi la mitad de toda la región), seguida por **Essonne (91)** con 2.008,4 ha, **Yvelines (78)** con 1.670,6 ha y **Val-d'Oise (95)** con 1.233,9 ha. París (75) y la *Petite Couronne* (92, 93, 94), ya muy urbanizadas, representan menos del 5% del consumo NAF reciente.

![Evolución anual y margen ZAN por departamento](assets/idf_zan_trends_and_budget.png)

---

## Organización del repositorio

```text
zan-land-consumption-france/
├── data/
│   ├── raw/
│   │   ├── idf_cerema_conso_2009_2021.csv   # Datos oficiales del Cerema (Île-de-France)
│   │   └── idf_ocsge_artif_2021.csv         # Datos oficiales OCS GE 2021 (Île-de-France)
│   └── processed/
│       ├── idf_zan_communes.csv             # Tabla consolidada por comuna (1.266 comunas)
│       └── idf_zan_communes.gpkg            # GeoPackage en EPSG:2154 listo para QGIS / PostGIS
├── sql/
│   ├── 01_schema_postgis.sql                # Esquema espacial en EPSG:2154 e índices GiST
│   └── 02_zan_spatial_indicators.sql        # Consultas por departamento, EPCI y vecindad (ST_Touches)
├── src/
│   └── build_zan_idf.py                     # Script Python (GeoPandas) que genera los datos y mapas
├── docs/
│   ├── index.html                           # Visor web público interactivo (Leaflet + GitHub Pages)
│   └── data/idf_zan_communes.geojson        # GeoJSON simplificado para carga rápida en navegador
├── assets/
│   ├── idf_zan_map_communes.png
│   └── idf_zan_trends_and_budget.png
├── requirements.txt
└── README.md
```

---

## Cómo ejecutarlo

1. Instala las librerías de Python:
   ```bash
   pip install -r requirements.txt
   ```
2. Ejecuta el script para reconstruir la tabla, el GeoPackage y las figuras:
   ```bash
   python src/build_zan_idf.py
   ```
3. **Opcional — cargar en PostgreSQL / PostGIS:**
   ```bash
   psql -d <tu_base> -f sql/01_schema_postgis.sql
   ogr2ogr -f "PostgreSQL" PG:"dbname=<tu_base>" data/processed/idf_zan_communes.gpkg -nln zan_idf.communes_zan -append
   psql -d <tu_base> -f sql/02_zan_spatial_indicators.sql
   ```

---

<a name="english-version"></a>

# Land Consumption & ZAN Trajectory Analysis in Île-de-France

**Live public interactive observatory (open to everyone, no setup required):**  
👉 **[napomalpica.github.io/zan-land-consumption-france](https://napomalpica.github.io/zan-land-consumption-france/)** *(FR / EN / ES)*

This repository pairs an **open citizen-facing web map** covering all **1,266 communes of Île-de-France** with a reproducible **Python (GeoPandas)** and **PostgreSQL / PostGIS** workflow to analyze natural, agricultural, and forest land consumption (ENAF) and **ZAN (*Zéro Artificialisation Nette*)** reference envelopes.

Anyone—residents, local officials, journalists, or planners—can search their commune on the live map to check 2011–2021 land consumption, housing vs. economic activity shares, 2021 artificialisation (OCS GE), and the 2021–2031 ZAN (-50%) envelope, or download the filtered CSV directly.

---

## What is ZAN and what does this project measure?

Under France's 2021 *Climat et Résilience* law, territories must reach **net zero land artificialisation (ZAN)** by 2050. As an intermediate milestone, land consumption between **2021 and 2031** must be cut by **50%** compared to the **2011–2021** reference decade.

For each commune, *département*, and *EPCI*, this workflow computes:
1. **2011–2021 baseline consumption (ha):** total NAF hectares consumed over ten years, broken down by use (housing, economic activity, mixed).
2. **2021–2031 ZAN envelope (ha):** 50% of the 2011–2021 baseline.
3. **Current artificialisation share (OCS GE 2021, %):** share of each commune already artificialised.
4. **Spatial neighbor check (PostGIS):** `ST_Touches` query comparing high-consumption communes with their immediate neighbors.

---

## Key Findings (Île-de-France, 2011–2021)

* **Regional total (2011–2021):** **9,880.3 ha** consumed → **4,940.1 ha** ZAN -50% reference envelope for 2021–2031.
* **Land-use breakdown:** Unlike most rural French regions where housing dominates, **economic activity** (*activité*) accounts for **48.3%** of consumed NAF land in Île-de-France, compared to **40.6%** for **housing** (*habitat*).
* **Concentration in the *Grande Couronne*:** **Seine-et-Marne (77)** alone accounts for **4,539.2 ha** (~46% of the region), followed by **Essonne (91)** (2,008.4 ha), **Yvelines (78)** (1,670.6 ha), and **Val-d'Oise (95)** (1,233.9 ha). Paris (75) and the inner ring (*Petite Couronne*: 92, 93, 94) represent less than 5% of recent NAF consumption.

---

## Running Locally

```bash
pip install -r requirements.txt
python src/build_zan_idf.py
```

To load the output GeoPackage into PostgreSQL / PostGIS and run the spatial queries:

```bash
psql -d <your_db> -f sql/01_schema_postgis.sql
ogr2ogr -f "PostgreSQL" PG:"dbname=<your_db>" data/processed/idf_zan_communes.gpkg -nln zan_idf.communes_zan -append
psql -d <your_db> -f sql/02_zan_spatial_indicators.sql
```

---

## Data Sources / Fuentes de Datos

* **Cerema — Observatoire de l'artificialisation des sols:** *Consommation d'espaces naturels, agricoles et forestiers (2009–2021)* via `data.gouv.fr`.
* **Mon diagnostic artificialisation (Cerema / MTE):** *Artificialisation des sols par commune (OCS GE 2021)* via `data.gouv.fr`.
* **IGN / Etalab:** *Contours des communes d'Île-de-France (Admin Express)* via `geo.api.gouv.fr`.
