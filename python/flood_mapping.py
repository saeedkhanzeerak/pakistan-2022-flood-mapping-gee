"""Python (earthengine-api) port of gee/flood_mapping_sindh_2022.js for notebooks and CI.

Usage
    pip install earthengine-api
    earthengine authenticate
    python python/flood_mapping.py --project YOUR_GCP_PROJECT --province Sindh
"""
import argparse

import ee

PARAMS = dict(pre=("2022-06-01", "2022-06-30"), post=("2022-08-25", "2022-09-10"),
              diff_db=-3, water_db=-16, max_slope=5, max_hand=15, min_pixels=8, scale=30)


def build(province: str, p: dict = PARAMS):
    aoi = ee.FeatureCollection("FAO/GAUL/2015/level1").filter(ee.Filter.And(
        ee.Filter.eq("ADM0_NAME", "Pakistan"), ee.Filter.eq("ADM1_NAME", province)))
    districts = ee.FeatureCollection("FAO/GAUL/2015/level2").filter(
        ee.Filter.eq("ADM1_NAME", province))
    s1 = (ee.ImageCollection("COPERNICUS/S1_GRD")
          .filter(ee.Filter.eq("instrumentMode", "IW"))
          .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VV"))
          .filter(ee.Filter.eq("orbitProperties_pass", "DESCENDING"))
          .filterBounds(aoi).select("VV"))

    def comp(start, end):
        return s1.filterDate(start, end).median().focalMedian(50, "circle", "meters").clip(aoi)

    pre, post = comp(*p["pre"]), comp(*p["post"])
    permanent = ee.Image("JRC/GSW1_4/GlobalSurfaceWater").select("seasonality").gte(10).unmask(0)
    slope = ee.Terrain.slope(ee.Image("USGS/SRTMGL1_003"))
    hand = ee.Image("MERIT/Hydro/v1_0_1").select("hnd")
    flood = (post.subtract(pre).lt(p["diff_db"]).And(post.lt(p["water_db"]))
             .And(permanent.Not()).And(slope.lt(p["max_slope"])).And(hand.lt(p["max_hand"])))
    flood = flood.updateMask(flood.connectedPixelCount(25, True).gte(p["min_pixels"]))
    flood = flood.selfMask().rename("flood")

    pop = (ee.ImageCollection("JRC/GHSL/P2023A/GHS_POP").filterDate("2020-01-01", "2020-12-31")
           .first().select("population_count"))
    crop = ee.ImageCollection("ESA/WorldCover/v200").first().select("Map").eq(40)
    frac = (flood.unmask(0).reduceResolution(reducer=ee.Reducer.mean(), maxPixels=1024)
            .reproject(crs=pop.projection()))
    stack = (flood.multiply(ee.Image.pixelArea()).divide(1e6).rename("flood_km2")
             .addBands(flood.And(crop).multiply(ee.Image.pixelArea()).divide(1e6).rename("crop_km2"))
             .addBands(pop.multiply(frac).rename("pop_exposed")))
    stats = stack.reduceRegions(collection=districts, reducer=ee.Reducer.sum(),
                                scale=p["scale"], tileScale=8)
    return aoi, flood, stats


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--province", default="Sindh")
    a = ap.parse_args()
    ee.Initialize(project=a.project)
    aoi, flood, stats = build(a.province)
    ee.batch.Export.table.toDrive(collection=stats, description=f"{a.province}_flood_stats_2022",
                                  folder="GEE_Pakistan_Flood", fileFormat="CSV").start()
    ee.batch.Export.image.toDrive(image=flood.toByte(), description=f"{a.province}_flood_2022",
                                  folder="GEE_Pakistan_Flood", region=aoi.geometry(), scale=10,
                                  crs="EPSG:32642", maxPixels=int(1e13)).start()
    print("Export tasks submitted; monitor at https://code.earthengine.google.com/tasks")


if __name__ == "__main__":
    main()
