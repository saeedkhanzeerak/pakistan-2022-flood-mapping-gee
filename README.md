# Pakistan 2022 Monsoon Floods: Sentinel-1 SAR Flood Mapping in Google Earth Engine

An operational, cloud-independent workflow that maps the **2022 Sindh flood extent** from **Sentinel-1 C-band SAR**. The extent is cross-checked against **Sentinel-2 MNDWI** and then used to estimate **population and cropland exposure by district**. Everything runs in Google Earth Engine, so no imagery needs to be downloaded.

> Monsoon cloud cover makes optical imagery unreliable during floods. SAR sees through cloud, and that is why emergency agencies such as UNOSAT and Copernicus EMS rely on it for rapid flood mapping.

## Workflow

```mermaid
flowchart LR
  A["Sentinel-1 GRD, VV, IW<br/>pre: June 2022<br/>post: late Aug to Sep 2022"] --> B["Median composite<br/>+ 50 m focal-median filter"]
  B --> C["Change detection<br/>VV drop of 3 dB or more<br/>and VV post below -16 dB"]
  C --> D{"Masks"}
  D -->|"JRC permanent water"| E["Clean candidate water"]
  D -->|"SRTM slope over 5 deg"| E
  D -->|"MERIT HAND over 15 m"| E
  E --> F["Connected-pixel cleanup<br/>8 px minimum"]
  F --> G["Flood extent, 10 m"]
  G --> H["Sentinel-2 MNDWI cross-check<br/>error matrix + kappa"]
  G --> I["Exposure: GHSL 2020 population<br/>ESA WorldCover cropland"]
  I --> J["District statistics<br/>FAO GAUL L2 to CSV"]
```

## Results

The workflow was run in the GEE Code Editor over the Sindh AOI. The post-event composite (late August to early September 2022) shows the detected flood extent concentrated in **north-western Sindh, on the right bank of the Indus**. This matches the pattern of the 2022 event, when water ponded between the Indus and the Kirthar foothills. Smaller detections appear in the **lower Indus delta** near the coast. Permanent water bodies are masked out, so the red pixels show new inundation only.

| Sindh AOI, district units and display layers | Detected flood extent, 2022 (red) |
|---|---|
| ![GEE layers](docs/figures/01_gee_districts_layers.png) | ![Flood extent](docs/figures/02_gee_flood_extent_sindh.png) |

*Screenshots from the GEE Code Editor (basemap © Google). Use the layer panel to switch between the pre/post SAR composites, the Sentinel-2 SWIR composite, permanent water and districts.*

### Quantitative outputs
The district statistics and the SAR-versus-optical agreement score are computed server-side and written by the two export tasks. That keeps the repo light and lets anyone regenerate the numbers for any province.

| Output | How it is produced | Fields |
|---|---|---|
| `sindh_flood_extent_2022.tif` | `Export.image.toDrive`, 10 m, EPSG:32642 | `flood` (1 = newly inundated) |
| `sindh_flood_district_stats_2022.csv` | `Export.table.toDrive` | `ADM2_NAME`, `district_km2`, `flood_km2`, `crop_km2`, `pop_exposed` |
| Agreement (console) | `errorMatrix` on a 2,000-point stratified sample | overall agreement, Cohen's κ |

## Datasets (all open, in the GEE catalogue)

| Layer | GEE ID | Role |
|---|---|---|
| Sentinel-1 GRD | `COPERNICUS/S1_GRD` | flood detection (VV backscatter) |
| Sentinel-2 SR | `COPERNICUS/S2_SR_HARMONIZED` | MNDWI optical cross-check |
| JRC Global Surface Water v1.4 | `JRC/GSW1_4/GlobalSurfaceWater` | permanent-water mask |
| MERIT Hydro | `MERIT/Hydro/v1_0_1` | HAND terrain mask |
| SRTM 30 m | `USGS/SRTMGL1_003` | slope mask |
| GHSL population 2020 | `JRC/GHSL/P2023A/GHS_POP` | population exposure |
| ESA WorldCover 2021 | `ESA/WorldCover/v200` | cropland exposure (class 40) |
| FAO GAUL 2015 | `FAO/GAUL/2015/level1`, `level2` | province & district units |

## Run it

**Code Editor (fastest).** Open [code.earthengine.google.com](https://code.earthengine.google.com), paste `gee/flood_mapping_sindh_2022.js` and click Run. Layers appear on the map, the accuracy check is printed to the console, and two export tasks show up under *Tasks*.

**Python / notebook:**
```bash
pip install -r requirements.txt
earthengine authenticate
python python/flood_mapping.py --project YOUR_GCP_PROJECT --province Sindh
```
To run the analysis for another province, change `PROVINCE` / `--province` (for example `Balochistan` or `Punjab`).

## Outputs
- `sindh_flood_extent_2022.tif`: binary flood raster, 10 m, UTM 42N (EPSG:32642)
- `sindh_flood_district_stats_2022.csv`: per district: area, flooded km², flooded cropland km², exposed population
- Console: S1 versus S2 error matrix, overall agreement and Cohen's κ

## Design choices
- **VV over VH.** VV gives stronger contrast between open water and land in agricultural plains.
- **A two-condition rule (change *and* absolute threshold).** Requiring both cuts false positives from wet soil and from radar shadow.
- **HAND < 15 m and slope < 5°.** These remove terrain-induced dark returns in the Kirthar Range on the western edge of the province.
- **Population via fractional overlap.** Each 100 m GHSL cell's population is weighted by the share of its area that is flooded, which avoids counting a whole cell when only part of it is wet.
- **Validation caveat.** MNDWI is an independent sensor, but it misses water under cloud and under vegetation canopy. The κ score therefore measures *agreement between sensors*, not accuracy against ground truth.

## Extending the work
- Run the same script for **Balochistan** and **Punjab** by changing `PROVINCE`.
- Swap the thresholds for **Otsu automatic thresholding** on the post-event histogram for a fully data-driven cut-off.
- Overlay the exported raster on the power assets in the companion repo below to flag generation sites inside the 2022 flood footprint.

## Related work
- [pakistan-power-flood-exposure-gis](https://github.com/saeedkhanzeerak/pakistan-power-flood-exposure-gis): overlay the exported extent on power assets.
- [south-asia-carbon-development-atlas](https://github.com/saeedkhanzeerak/south-asia-carbon-development-atlas)

---
**Author:** Muhammad Saeed Akhtar, GIS & Remote Sensing Specialist · [GeoVarix Solutions LLC](https://saeedkhanzeerak.github.io) · [GitHub](https://github.com/saeedkhanzeerak)
