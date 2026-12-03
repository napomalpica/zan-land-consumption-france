-- PostgreSQL / PostGIS schema for Île-de-France ZAN land consumption analysis
-- Projected CRS: EPSG:2154 (RGF93 / Lambert-93, official CRS for metropolitan France)

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE SCHEMA IF NOT EXISTS zan_idf;

DROP TABLE IF EXISTS zan_idf.communes_zan CASCADE;

CREATE TABLE zan_idf.communes_zan (
    code_insee          VARCHAR(5) PRIMARY KEY,
    nom_commune         TEXT NOT NULL,
    code_dep            VARCHAR(3) NOT NULL,
    nom_dep             TEXT NOT NULL,
    epci_nom            TEXT,
    pop_2018            INTEGER,
    pop_var_13_18       INTEGER,
    surface_km2         DOUBLE PRECISION,
    conso_11_21_ha      DOUBLE PRECISION,
    conso_hab_11_21_ha  DOUBLE PRECISION,
    conso_act_11_21_ha  DOUBLE PRECISION,
    conso_mix_11_21_ha  DOUBLE PRECISION,
    budget_zan_21_31_ha DOUBLE PRECISION,
    conso_pct_surf      DOUBLE PRECISION,
    artif_ocsge_2021_pct DOUBLE PRECISION,
    geom                geometry(MultiPolygon, 2154) NOT NULL
);

CREATE INDEX idx_communes_zan_geom
    ON zan_idf.communes_zan USING GIST (geom);

CREATE INDEX idx_communes_zan_dep
    ON zan_idf.communes_zan (code_dep);

CREATE INDEX idx_communes_zan_epci
    ON zan_idf.communes_zan (epci_nom);
