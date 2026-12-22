import { generateScaleFixture } from '../../../../tools/build-map/src/importer/scale-fixture';

/** A small source and the curation the browser form would write for it (no context, no insets). */
export function smallImport(side = 128): { file: Blob; name: string; curation: Record<string, unknown> } {
  const fixture = generateScaleFixture({ units: 60, islandUnits: 0, columns: 10, factions: 4, seas: 2, verticesPerSide: 4, side, minPieceSize: 1, insetAt: [0, 0] });
  const curation: Record<string, unknown> = { ...fixture.curation, context: [], insets: [], factionBy: { property: 'prov', nameProperty: 'prov' } };
  return { file: new Blob([fixture.primary as Uint8Array<ArrayBuffer>]), name: 'primary.geojson', curation };
}
