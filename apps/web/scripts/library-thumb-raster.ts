// Builds the wider-frame raster used only for region thumbnails (countries mode): grey neighbours fill the
// full 16:10 crop without straight land cuts at the source raster edge. Sea seeds and tiling are planned for
// this wider frame so no stored seed lands on land or inside an old inset rectangle.
import { convertMap, type Converted } from '../../../tools/build-map/src/importer/import';
import { parseCuration } from '../../../tools/build-map/src/importer/curation';
import { featuresOf, prepareLibraryConversion, type WZone } from '../../../tools/build-map/src/library/country';
import { readContextPolygons, rotateLibraryContext } from '../../../tools/build-map/src/library/context';
import { THUMB_CONVERSION_MARGIN } from '../../../tools/build-map/src/library/thumb';
import {
  libraryRegionRequest,
  regionLibraryMap,
  type LibraryRegion,
} from '../src/core/map-library';

export function regionThumbnailOutcome(
  regions: readonly LibraryRegion[],
  regionId: string,
  name: string,
  contextBytes: Uint8Array,
  mode: 'countries' | 'provinces' = 'countries',
): Converted {
  const map = regionLibraryMap(regions, regionId, mode);
  const copy = new ArrayBuffer(contextBytes.length);
  new Uint8Array(copy).set(contextBytes);
  const request = libraryRegionRequest(regions, regionId, {
    name,
    mode,
    context: new Blob([copy]),
  });
  const original = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
  if (!original.ok) throw new Error(`${regionId}: ${JSON.stringify(original.errors)}`);
  const colorByKey = new Map(original.value.factions.map((faction) => [faction.key, faction.color]));
  const zones: WZone[] = map.zones.map((zone) => ({
    key: zone.key,
    name: zone.name,
    ...(zone.region === undefined ? {} : { region: zone.region }),
    polygons: zone.polygons.map((polygon) => ({
      gridOuter: [],
      gridHoles: [],
      outer: polygon.outer as [number, number][],
      holes: polygon.holes as [number, number][][],
    })),
    clusterPolygons: [],
  }));
  const built = featuresOf(zones);
  const { crop: _storedCrop, ...baseParams } = original.value.params;
  const margin = Math.max(baseParams.margin, THUMB_CONVERSION_MARGIN);
  const params = { ...baseParams, margin, minPieceSize: 1 };
  const insets = margin > baseParams.margin ? [] : original.value.insets;
  const context = rotateLibraryContext(
    { bytes: contextBytes, polygons: readContextPolygons(contextBytes) },
    map.rotation ?? 0,
  );
  const prepared = prepareLibraryConversion(built.features, zones, new Set(map.exclude), params, insets, context);
  if (!prepared.ok) throw new Error(`${regionId}: thumbnail preparation failed: ${prepared.error}`);
  const curation = {
    ...prepared.value.curation,
    primary: `${map.id}.geojson`,
    factions: prepared.value.curation.factions.map((faction) => {
      const color = colorByKey.get(faction.key);
      return color === undefined ? faction : { ...faction, color };
    }),
  };
  const outcome = convertMap({
    curation,
    primary: { file: curation.primary, bytes: new TextEncoder().encode(JSON.stringify(built.geojson)) },
    context: prepared.value.contextInput,
  });
  if (!outcome.ok) throw new Error(`${regionId}: thumbnail conversion failed ${outcome.stage} ${JSON.stringify(outcome.errors).slice(0, 300)}`);
  if (outcome.details.bridges.length > 0) throw new Error(`${regionId}: thumbnail has ${outcome.details.bridges.length} bridges`);
  return outcome;
}
