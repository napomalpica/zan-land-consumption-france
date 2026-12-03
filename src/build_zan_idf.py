"""Build Île-de-France ZAN (Zéro Artificialisation Nette) geospatial dataset and figures.

Reads official Cerema open data (data/raw/), fetches IGN Admin Express commune contours
via geo.api.gouv.fr, computes 2011–2021 land consumption and 2021–2031 (-50%) ZAN budgets
in EPSG:2154 (Lambert-93), exports a QGIS-ready GeoPackage + CSV, and generates two figures.
"""

from pathlib import Path
import geopandas as gpd
import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
import numpy as np
import pandas as pd
import requests


ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
PROC_DIR = ROOT / "data" / "processed"
ASSETS_DIR = ROOT / "assets"

PROC_DIR.mkdir(parents=True, exist_ok=True)
ASSETS_DIR.mkdir(parents=True, exist_ok=True)

IDF_DEPS = ["75", "77", "78", "91", "92", "93", "94", "95"]
YEARS_ZAN = [
    ("11", "12"), ("12", "13"), ("13", "14"), ("14", "15"), ("15", "16"),
    ("16", "17"), ("17", "18"), ("18", "19"), ("19", "20"), ("20", "21"),
]


def fetch_idf_communes() -> gpd.GeoDataFrame:
    """Download Île-de-France commune polygons from geo.api.gouv.fr and project to EPSG:2154."""
    frames = []
    for dep in IDF_DEPS:
        url = f"https://geo.api.gouv.fr/departements/{dep}/communes?format=geojson&geometry=contour"
        resp = requests.get(url, timeout=30)
        resp.raise_for_status()
        gdf = gpd.GeoDataFrame.from_features(resp.json()["features"], crs="EPSG:4326")
        frames.append(gdf[["code", "nom", "geometry"]])
    communes = pd.concat(frames, ignore_index=True)
    communes = gpd.GeoDataFrame(communes, geometry="geometry", crs="EPSG:4326").to_crs("EPSG:2154")
    communes = communes.rename(columns={"code": "code_insee", "nom": "nom_geo"})
    return communes


def load_and_prepare_tables() -> tuple[pd.DataFrame, pd.DataFrame]:
    """Load Cerema NAF consumption (2009–2021) and OCS GE artificialisation (2021)."""
    conso = pd.read_csv(RAW_DIR / "idf_cerema_conso_2009_2021.csv", sep=";", dtype={"idcom": str, "iddep": str})
    ocsge = pd.read_csv(RAW_DIR / "idf_ocsge_artif_2021.csv", dtype={"commune_code": str, "departement_code": str})

    # Convert m² to hectares for the official ZAN reference decade (2011–2021)
    naf_cols = [f"naf{y1}art{y2}" for y1, y2 in YEARS_ZAN]
    hab_cols = [f"art{y1}hab{y2}" for y1, y2 in YEARS_ZAN]
    act_cols = [f"art{y1}act{y2}" for y1, y2 in YEARS_ZAN]
    mix_cols = [f"art{y1}mix{y2}" for y1, y2 in YEARS_ZAN]

    for col in naf_cols + hab_cols + act_cols + mix_cols:
        conso[col] = pd.to_numeric(conso[col], errors="coerce").fillna(0.0)

    conso["conso_11_21_ha"] = conso[naf_cols].sum(axis=1) / 10000.0
    conso["conso_hab_11_21_ha"] = conso[hab_cols].sum(axis=1) / 10000.0
    conso["conso_act_11_21_ha"] = conso[act_cols].sum(axis=1) / 10000.0
    conso["conso_mix_11_21_ha"] = conso[mix_cols].sum(axis=1) / 10000.0
    conso["budget_zan_21_31_ha"] = conso["conso_11_21_ha"] * 0.50

    # Annual regional totals for trend chart
    annual_rows = []
    for y1, y2 in YEARS_ZAN:
        annual_rows.append(
            {
                "period": f"20{y1}–20{y2}",
                "total_ha": conso[f"naf{y1}art{y2}"].sum() / 10000.0,
                "habitat_ha": conso[f"art{y1}hab{y2}"].sum() / 10000.0,
                "activite_ha": conso[f"art{y1}act{y2}"].sum() / 10000.0,
                "mixte_ha": (conso[f"art{y1}mix{y2}"].sum() + conso[f"art{y1}inc{y2}"].sum()) / 10000.0,
            }
        )
    annual_df = pd.DataFrame(annual_rows)

    conso_clean = pd.DataFrame(
        {
            "code_insee": conso["idcom"].str.zfill(5),
            "nom_commune": conso["idcomtxt"],
            "code_dep": conso["iddep"].str.zfill(2),
            "nom_dep": conso["iddeptxt"],
            "epci_nom": conso["epci21txt"].fillna(""),
            "pop_2018": pd.to_numeric(conso["pop18"], errors="coerce").fillna(0).astype(int),
            "pop_var_13_18": pd.to_numeric(conso["pop1318"], errors="coerce").fillna(0).astype(int),
            "conso_11_21_ha": conso["conso_11_21_ha"].round(3),
            "conso_hab_11_21_ha": conso["conso_hab_11_21_ha"].round(3),
            "conso_act_11_21_ha": conso["conso_act_11_21_ha"].round(3),
            "conso_mix_11_21_ha": conso["conso_mix_11_21_ha"].round(3),
            "budget_zan_21_31_ha": conso["budget_zan_21_31_ha"].round(3),
        }
    )

    ocsge_clean = pd.DataFrame(
        {
            "code_insee": ocsge["commune_code"].str.zfill(5),
            "artif_ocsge_2021_pct": pd.to_numeric(ocsge["pourcent_artif_2"], errors="coerce").round(2),
        }
    )

    merged = conso_clean.merge(ocsge_clean, on="code_insee", how="left")
    return merged, annual_df


def configure_style() -> None:
    plt.rcParams.update(
        {
            "figure.facecolor": "#FFFFFF",
            "axes.facecolor": "#FFFFFF",
            "axes.edgecolor": "#CBD5E1",
            "axes.linewidth": 0.8,
            "axes.labelcolor": "#1E293B",
            "xtick.color": "#475569",
            "ytick.color": "#334155",
            "text.color": "#0F172A",
            "font.family": "DejaVu Sans",
            "font.size": 10,
            "grid.color": "#E2E8F0",
            "grid.linewidth": 0.7,
        }
    )


def plot_idf_maps(gdf: gpd.GeoDataFrame) -> None:
    deps = gdf.dissolve(by="code_dep", as_index=False)

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(15.5, 6.8))
    fig.subplots_adjust(wspace=0.10, top=0.84, bottom=0.10, left=0.03, right=0.97)

    # Panel A: OCS GE 2021 artificialisation share (%)
    gdf.plot(
        column="artif_ocsge_2021_pct",
        ax=ax1,
        cmap="YlOrRd",
        vmin=0,
        vmax=100,
        edgecolor="#FFFFFF",
        linewidth=0.12,
        missing_kwds={"color": "#E2E8F0"},
    )
    deps.boundary.plot(ax=ax1, color="#1E293B", linewidth=0.9)
    ax1.set_title("A. Artificialised Surface Share — OCS GE 2021 (%)", fontsize=11.5, fontweight="bold", pad=10)
    ax1.set_axis_off()

    sm1 = plt.cm.ScalarMappable(cmap="YlOrRd", norm=mcolors.Normalize(vmin=0, vmax=100))
    sm1.set_array([])
    cbar1 = fig.colorbar(sm1, ax=ax1, orientation="horizontal", fraction=0.045, pad=0.02, shrink=0.78)
    cbar1.set_label("Artificialised area (% of commune)", fontsize=9, color="#334155")

    # Panel B: 2011–2021 NAF land consumption (ha)
    vmax_conso = 50.0
    gdf.plot(
        column="conso_11_21_ha",
        ax=ax2,
        cmap="BuPu",
        vmin=0,
        vmax=vmax_conso,
        edgecolor="#FFFFFF",
        linewidth=0.12,
        missing_kwds={"color": "#E2E8F0"},
    )
    deps.boundary.plot(ax=ax2, color="#1E293B", linewidth=0.9)
    ax2.set_title("B. NAF Land Consumption 2011–2021 (ha / commune)", fontsize=11.5, fontweight="bold", pad=10)
    ax2.set_axis_off()

    sm2 = plt.cm.ScalarMappable(cmap="BuPu", norm=mcolors.Normalize(vmin=0, vmax=vmax_conso))
    sm2.set_array([])
    cbar2 = fig.colorbar(sm2, ax=ax2, orientation="horizontal", fraction=0.045, pad=0.02, shrink=0.78, extend="max")
    cbar2.set_label("Consumed NAF land 2011–2021 (ha, capped at 50+ ha)", fontsize=9, color="#334155")

    # Subtle department number labels on both panels
    for _, row in deps.iterrows():
        pt = row.geometry.representative_point()
        for ax in (ax1, ax2):
            ax.text(
                pt.x,
                pt.y,
                row["code_dep"],
                fontsize=8.5,
                fontweight="bold",
                color="#0F172A",
                ha="center",
                va="center",
                bbox={"boxstyle": "round,pad=0.15", "facecolor": "#FFFFFF", "alpha": 0.72, "edgecolor": "none"},
            )

    fig.suptitle(
        "Île-de-France — Artificialisation & NAF Land Consumption by Commune (EPSG:2154)",
        fontsize=13.5,
        fontweight="bold",
        y=0.95,
    )
    fig.text(
        0.5,
        0.02,
        "Sources: Cerema (Consommation d'espaces NAF 2009–2021), Mon diagnostic artificialisation (OCS GE 2021), IGN Admin Express.",
        ha="center",
        fontsize=8.5,
        color="#64748B",
    )

    out_path = ASSETS_DIR / "idf_zan_map_communes.png"
    fig.savefig(out_path, dpi=180)
    plt.close(fig)
    print(f"Saved {out_path}")


def plot_trends_and_budgets(gdf: gpd.GeoDataFrame, annual_df: pd.DataFrame) -> None:
    dep_agg = (
        gdf.groupby(["code_dep", "nom_dep"], as_index=False)
        .agg(conso_11_21_ha=("conso_11_21_ha", "sum"), budget_21_31_ha=("budget_zan_21_31_ha", "sum"))
        .sort_values("conso_11_21_ha", ascending=True)
    )
    dep_agg["label"] = dep_agg["nom_dep"] + " (" + dep_agg["code_dep"] + ")"

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(15.5, 6.2), gridspec_kw={"width_ratios": [1.1, 1.0]})
    fig.subplots_adjust(wspace=0.32, top=0.84, bottom=0.16, left=0.07, right=0.96)

    # Panel A: Annual NAF consumption by use (2011–2021)
    x = np.arange(len(annual_df))
    b1 = ax1.bar(x, annual_df["habitat_ha"], label="Housing (Habitat)", color="#2563EB", width=0.68)
    b2 = ax1.bar(
        x,
        annual_df["activite_ha"],
        bottom=annual_df["habitat_ha"],
        label="Economic activity (Activité)",
        color="#F59E0B",
        width=0.68,
    )
    ax1.bar(
        x,
        annual_df["mixte_ha"],
        bottom=annual_df["habitat_ha"] + annual_df["activite_ha"],
        label="Mixed / Other",
        color="#94A3B8",
        width=0.68,
    )

    ax1.set_xticks(x)
    ax1.set_xticklabels(annual_df["period"], rotation=35, ha="right", fontsize=8.8)
    ax1.set_ylabel("Consumed NAF area (hectares / year)", fontsize=9.8, fontweight="bold")
    ax1.set_title("A. Annual NAF Land Consumption by Use (2011–2021)", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    ax1.grid(axis="y", linestyle="--", alpha=0.8)
    ax1.set_axisbelow(True)
    ax1.spines["top"].set_visible(False)
    ax1.spines["right"].set_visible(False)
    ax1.legend(frameon=True, facecolor="#F8FAFC", edgecolor="#CBD5E1", fontsize=8.8, loc="upper right")

    # Panel B: Reference 2011–2021 vs. ZAN 2021–2031 (-50%) envelope by department
    y = np.arange(len(dep_agg))
    h = 0.36
    ax2.barh(y + h / 2, dep_agg["conso_11_21_ha"], height=h, color="#475569", label="2011–2021 baseline (ha)")
    ax2.barh(y - h / 2, dep_agg["budget_21_31_ha"], height=h, color="#0D9488", label="2021–2031 ZAN -50% envelope (ha)")

    ax2.set_yticks(y)
    ax2.set_yticklabels(dep_agg["label"], fontsize=9)
    ax2.set_xlabel("Hectares (ha)", fontsize=9.8, fontweight="bold")
    ax2.set_title("B. 2011–2021 Baseline vs. ZAN -50% Envelope", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    ax2.set_xlim(0, dep_agg["conso_11_21_ha"].max() * 1.18)
    ax2.grid(axis="x", linestyle="--", alpha=0.8)
    ax2.set_axisbelow(True)
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_visible(False)
    ax2.legend(frameon=True, facecolor="#F8FAFC", edgecolor="#CBD5E1", fontsize=8.8, loc="lower right")

    for idx, row in enumerate(dep_agg.itertuples()):
        ax2.text(
            row.conso_11_21_ha + 45,
            idx + h / 2,
            f"{row.conso_11_21_ha:,.0f}",
            va="center",
            fontsize=8,
            color="#334155",
        )

    fig.suptitle(
        "Île-de-France ZAN Trajectory — Land Consumption Uses & Departmental Envelopes",
        fontsize=13.5,
        fontweight="bold",
        y=0.95,
    )
    fig.text(
        0.5,
        0.025,
        "Source: Cerema — Consommation d'espaces NAF (2011–2021 reference decade under Loi Climat et Résilience).",
        ha="center",
        fontsize=8.5,
        color="#64748B",
    )

    out_path = ASSETS_DIR / "idf_zan_trends_and_budget.png"
    fig.savefig(out_path, dpi=180)
    plt.close(fig)
    print(f"Saved {out_path}")


def main() -> None:
    configure_style()
    print("Downloading Île-de-France commune geometries (IGN / geo.api.gouv.fr)...")
    communes = fetch_idf_communes()
    print(f"Fetched {len(communes)} communes in EPSG:2154")

    stats, annual_df = load_and_prepare_tables()
    gdf = communes.merge(stats, on="code_insee", how="inner")
    gdf["surface_km2"] = (gdf.geometry.area / 1e6).round(3)
    gdf["conso_pct_surf"] = ((gdf["conso_11_21_ha"] / (gdf["surface_km2"] * 100.0)) * 100.0).round(2)

    cols = [
        "code_insee", "nom_commune", "code_dep", "nom_dep", "epci_nom",
        "pop_2018", "pop_var_13_18", "surface_km2",
        "conso_11_21_ha", "conso_hab_11_21_ha", "conso_act_11_21_ha", "conso_mix_11_21_ha",
        "budget_zan_21_31_ha", "conso_pct_surf", "artif_ocsge_2021_pct", "geometry",
    ]
    gdf = gdf[cols]

    csv_out = PROC_DIR / "idf_zan_communes.csv"
    gpkg_out = PROC_DIR / "idf_zan_communes.gpkg"
    gdf.drop(columns="geometry").to_csv(csv_out, index=False)
    gdf.to_file(gpkg_out, layer="communes_zan_idf", driver="GPKG")
    print(f"Exported {csv_out} ({len(gdf)} rows) and {gpkg_out}")

    # Print verified summary statistics
    tot_ha = gdf["conso_11_21_ha"].sum()
    hab_pct = 100.0 * gdf["conso_hab_11_21_ha"].sum() / tot_ha
    act_pct = 100.0 * gdf["conso_act_11_21_ha"].sum() / tot_ha
    print(f"\n=== Île-de-France Summary (2011–2021) ===")
    print(f"Communes matched: {len(gdf)}")
    print(f"Total NAF consumed 2011–2021: {tot_ha:,.1f} ha")
    print(f"ZAN 2021–2031 (-50%) envelope: {tot_ha * 0.5:,.1f} ha")
    print(f"Housing share: {hab_pct:.1f}% | Economic activity share: {act_pct:.1f}%")
    print("\nBy department (ha):")
    print(
        gdf.groupby(["code_dep", "nom_dep"])[["conso_11_21_ha", "budget_zan_21_31_ha"]]
        .sum()
        .sort_values("conso_11_21_ha", ascending=False)
        .round(1)
    )

    plot_idf_maps(gdf)
    plot_trends_and_budgets(gdf, annual_df)


if __name__ == "__main__":
    main()
