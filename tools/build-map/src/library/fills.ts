// Spec 052 map library: fills holes left by separate Natural Earth features (bases, leased areas,
// disputed strips) into the country that surrounds them. Pure and deterministic.

import { bboxGap, polygonBbox, readGeometryPolygons, type RawPolygon, type RawZone } from './zones';

/** Natural Earth features with an invalid ISO that sit inside a country; the target is the surrounding country ISO2. */
export const HOLE_FILL_TARGETS: Readonly<Record<string, string>> = {
  KAB: 'KZ', // Baikonur Cosmodrome inside Kazakhstan
  ESB: 'CY', // Dhekelia Sovereign Base Area inside Cyprus
  WSB: 'CY', // Akrotiri Sovereign Base Area inside Cyprus
  CYN: 'CY', // Northern Cyprus (fills the hole rather than leaving it background)
  USG: 'CU', // Guantanamo Bay US Naval Base inside Cuba
  SOL: 'SO', // Somaliland inside Somalia
  KAS: 'IN', // Siachen Glacier strip (India)
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Extracts the polygons of separate features with an invalid ISO that map to a surrounding country. */
export function extractHoleFills(source: unknown): Map<string, RawPolygon[]> {
  const out = new Map<string, RawPolygon[]>();
  if (!isObject(source) || !Array.isArray(source.features)) return out;
  for (const feature of source.features) {
    if (!isObject(feature) || !isObject(feature.properties)) continue;
    const props = feature.properties;
    const iso = props.iso_a2;
    if (typeof iso === 'string' && /^[A-Z]{2}$/.test(iso)) continue;
    const adm0 = props.adm0_a3;
    if (typeof adm0 !== 'string' || !Object.hasOwn(HOLE_FILL_TARGETS, adm0)) continue;
    const target = HOLE_FILL_TARGETS[adm0]!;
    const polygons = readGeometryPolygons(feature.geometry);
    if (polygons === null || polygons.length === 0) continue;
    const list = out.get(target) ?? [];
    list.push(...polygons);
    out.set(target, list);
  }
  return out;
}

/** Appends each fill polygon to the country's nearest raw zone (smallest bbox gap; ties to the first zone). */
export function appendHoleFills(zonesByCountry: Map<string, RawZone[]>, fills: Map<string, RawPolygon[]>): void {
  for (const [iso, polygons] of fills) {
    const zones = zonesByCountry.get(iso);
    if (zones === undefined) continue;
    for (const polygon of polygons) {
      const box = polygonBbox(polygon);
      if (box === null) continue;
      let best = 0;
      let bestGap = Infinity;
      for (let i = 0; i < zones.length; i++) {
        let gap = Infinity;
        for (const existing of zones[i]!.polygons) {
          const b = polygonBbox(existing);
          if (b === null) continue;
          const d = bboxGap(box, b);
          if (d < gap) gap = d;
        }
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      }
      zones[best]!.polygons.push(polygon);
    }
  }
}
