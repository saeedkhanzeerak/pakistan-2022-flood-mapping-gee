/**
 * Pakistan 2022 Monsoon Floods: Sentinel-1 SAR change-detection flood mapping (Sindh)
 * Author: Muhammad Saeed Akhtar (GeoVarix Solutions LLC)
 * Paste into https://code.earthengine.google.com and Run.
 *
 * Workflow: S1 GRD (VV, IW) pre/post composites -> speckle filter -> dB difference
 *   -> thresholds -> masks (permanent water, slope, HAND) -> connectivity cleanup
 *   -> S2 MNDWI cross-check -> exposure (GHSL population, ESA WorldCover cropland)
 *   -> district (GAUL L2) statistics -> exports.
 */

// ---------------- Parameters ----------------
var PROVINCE   = 'Sindh';
var PRE_START  = '2022-06-01', PRE_END  = '2022-06-30';   // pre-monsoon baseline
var POST_START = '2022-08-25', POST_END = '2022-09-10';   // near peak inundation
var DIFF_DB    = -3;    // post - pre backscatter drop (dB)
var WATER_DB   = -16;   // absolute VV threshold for open water (dB)
var MAX_SLOPE  = 5;     // degrees
var MAX_HAND   = 15;    // metres above nearest drainage
var MIN_PIXELS = 8;     // connected-pixel minimum (~0.08 ha at 10 m)
var SCALE      = 30;    // statistics scale (m)

// ---------------- AOI ----------------
var gaul1 = ee.FeatureCollection('FAO/GAUL/2015/level1');
var aoi = gaul1.filter(ee.Filter.and(
  ee.Filter.eq('ADM0_NAME', 'Pakistan'), ee.Filter.eq('ADM1_NAME', PROVINCE)));
var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM1_NAME', PROVINCE));
Map.centerObject(aoi, 7);

// ---------------- Sentinel-1 ----------------
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING'))
  .filterBounds(aoi)
  .select('VV');

function composite(start, end) {
  // GRD in GEE is already in dB; median composite + focal median speckle filter (50 m)
  return s1.filterDate(start, end).median()
    .focalMedian(50, 'circle', 'meters')
    .clip(aoi);
}
var pre  = composite(PRE_START, PRE_END);
var post = composite(POST_START, POST_END);
var diff = post.subtract(pre).rename('diff_db');

// ---------------- Masks ----------------
var gsw   = ee.Image('JRC/GSW1_4/GlobalSurfaceWater');
var permanent = gsw.select('seasonality').gte(10).unmask(0);          // water >= 10 months/yr
var slope = ee.Terrain.slope(ee.Image('USGS/SRTMGL1_003'));
var hand  = ee.Image('MERIT/Hydro/v1_0_1').select('hnd');

var flood = diff.lt(DIFF_DB).and(post.lt(WATER_DB))
  .and(permanent.not())
  .and(slope.lt(MAX_SLOPE))
  .and(hand.lt(MAX_HAND));
flood = flood.updateMask(flood.connectedPixelCount(25, true).gte(MIN_PIXELS))
  .selfMask().rename('flood');

// ---------------- Sentinel-2 MNDWI cross-check ----------------
function maskS2(img) {
  var scl = img.select('SCL');
  var clear = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10));  // shadow, cloud, cirrus
  return img.updateMask(clear);
}
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(aoi).filterDate(POST_START, POST_END)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60))
  .map(maskS2).median().clip(aoi);
var mndwi = s2.normalizedDifference(['B3', 'B11']).rename('mndwi');
var s2Water = mndwi.gt(0).and(permanent.not());

// Agreement on pixels that are cloud-free in S2 (stratified sample)
var ref = s2Water.rename('s2').addBands(flood.unmask(0).rename('s1'))
  .updateMask(mndwi.mask());
var sample = ref.stratifiedSample({
  numPoints: 2000, classBand: 's2', region: aoi.geometry(), scale: SCALE,
  seed: 42, tileScale: 8, geometries: false});
var cm = sample.errorMatrix('s2', 's1');
print('S1 vs S2-MNDWI error matrix', cm);
print('Overall agreement', cm.accuracy(), 'Kappa', cm.kappa());

// ---------------- Exposure ----------------
var pop = ee.ImageCollection('JRC/GHSL/P2023A/GHS_POP')
  .filterDate('2020-01-01', '2020-12-31').first().select('population_count');
var cropland = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map').eq(40);

var areaKm2   = flood.multiply(ee.Image.pixelArea()).divide(1e6).rename('flood_km2');
var cropKm2   = flood.and(cropland).multiply(ee.Image.pixelArea()).divide(1e6).rename('crop_km2');
// Population: share of each 100 m GHSL cell that is flooded x people in the cell
var floodFrac = flood.unmask(0).reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 1024})
  .reproject({crs: pop.projection()});
var popExposed = pop.multiply(floodFrac).rename('pop_exposed');

var stack = areaKm2.addBands(cropKm2).addBands(popExposed);
var districtStats = stack.reduceRegions({
  collection: districts, reducer: ee.Reducer.sum(), scale: SCALE, tileScale: 8
}).map(function (f) {
  return f.set('district_km2', f.geometry().area(100).divide(1e6))
          .select(['ADM2_NAME', 'district_km2', 'flood_km2', 'crop_km2', 'pop_exposed']);
});
print('District statistics (first 5)', districtStats.limit(5));

// ---------------- Visualisation ----------------
Map.addLayer(pre,  {min: -25, max: 0}, 'S1 VV pre (dB)', false);
Map.addLayer(post, {min: -25, max: 0}, 'S1 VV post (dB)', false);
Map.addLayer(s2,   {bands: ['B11', 'B8', 'B4'], min: 0, max: 3500}, 'S2 SWIR composite', false);
Map.addLayer(permanent.selfMask(), {palette: ['#08306b']}, 'Permanent water');
Map.addLayer(flood, {palette: ['#e31a1c']}, 'Flood extent 2022');
Map.addLayer(ee.Image().paint(districts, 0, 1), {palette: ['#333333']}, 'Districts');

// ---------------- Exports ----------------
Export.image.toDrive({
  image: flood.toByte(), description: 'sindh_flood_extent_2022', folder: 'GEE_Pakistan_Flood',
  region: aoi.geometry(), scale: 10, crs: 'EPSG:32642', maxPixels: 1e13});
Export.table.toDrive({
  collection: districtStats, description: 'sindh_flood_district_stats_2022',
  folder: 'GEE_Pakistan_Flood', fileFormat: 'CSV'});
