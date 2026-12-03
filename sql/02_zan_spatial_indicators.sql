-- Spatial & territorial ZAN (Zéro Artificialisation Nette) queries in PostGIS
-- Reference period: 2011–2021 | Target reduction (-50%): 2021–2031

-- 1. Department-level summary: 2011–2021 baseline, 2021–2031 ZAN budget (-50%),
--    and housing vs. economic activity breakdown.
SELECT
    code_dep,
    nom_dep,
    COUNT(*)                                                          AS nb_communes,
    ROUND((SUM(ST_Area(geom)) / 1e6)::numeric, 1)                     AS surface_km2,
    ROUND(SUM(conso_11_21_ha)::numeric, 1)                            AS conso_11_21_ha,
    ROUND(SUM(budget_zan_21_31_ha)::numeric, 1)                       AS budget_zan_21_31_ha,
    ROUND(
        100.0 * SUM(conso_hab_11_21_ha) / NULLIF(SUM(conso_11_21_ha), 0)
    , 1)                                                              AS part_habitat_pct,
    ROUND(
        100.0 * SUM(conso_act_11_21_ha) / NULLIF(SUM(conso_11_21_ha), 0)
    , 1)                                                              AS part_activite_pct,
    ROUND(AVG(artif_ocsge_2021_pct)::numeric, 1)                      AS artif_moy_2021_pct
FROM zan_idf.communes_zan
GROUP BY code_dep, nom_dep
ORDER BY conso_11_21_ha DESC;


-- 2. Top 15 EPCIs (intercommunalités) by 2011–2021 NAF land consumption
SELECT
    epci_nom,
    COUNT(*)                                       AS nb_communes,
    ROUND(SUM(conso_11_21_ha)::numeric, 1)         AS conso_11_21_ha,
    ROUND(SUM(budget_zan_21_31_ha)::numeric, 1)    AS budget_zan_21_31_ha,
    ROUND(
        (SUM(conso_11_21_ha) * 10000.0 / NULLIF(SUM(pop_2018), 0))::numeric
    , 1)                                           AS m2_par_habitant
FROM zan_idf.communes_zan
WHERE epci_nom IS NOT NULL AND epci_nom <> ''
GROUP BY epci_nom
ORDER BY conso_11_21_ha DESC
LIMIT 15;


-- 3. Spatial spillover check: communes with high NAF consumption (> 50 ha)
--    and the average consumption of their immediate neighboring communes (ST_Touches).
WITH high_conso AS (
    SELECT code_insee, nom_commune, code_dep, conso_11_21_ha, geom
    FROM zan_idf.communes_zan
    WHERE conso_11_21_ha >= 50
)
SELECT
    h.code_insee,
    h.nom_commune,
    h.code_dep,
    ROUND(h.conso_11_21_ha::numeric, 1)            AS conso_commune_ha,
    COUNT(n.code_insee)                            AS nb_voisines,
    ROUND(AVG(n.conso_11_21_ha)::numeric, 1)       AS conso_moy_voisines_ha
FROM high_conso h
JOIN zan_idf.communes_zan n
  ON ST_Touches(h.geom, n.geom)
 AND h.code_insee <> n.code_insee
GROUP BY h.code_insee, h.nom_commune, h.code_dep, h.conso_11_21_ha
ORDER BY h.conso_11_21_ha DESC
LIMIT 20;
