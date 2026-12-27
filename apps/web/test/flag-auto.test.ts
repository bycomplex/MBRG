import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadFlagCatalogue, loadRegionalFlagCatalogue } from '../src/core/flag-catalogue';
import { autoAssignFlags, normalizeFlagName } from '../src/core/flag-auto';

// Spec 052 FR-979: automatic flags from the catalogue; exact normalized names and aliases, never overwrite existing flags,
// ties stay empty, current countries by default and historical flags only for a map of that era.

const readJson = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;

describe('spec 052 autoAssignFlags: exact normalized matching', () => {
  it('normalizes case, accents and whitespace only', () => {
    expect(normalizeFlagName('  REINO   Unido  ')).toBe('reino unido');
    expect(normalizeFlagName('España')).toBe('espana');
    expect(normalizeFlagName('Países  Bajos')).toBe('paises bajos');
    expect(normalizeFlagName('Côte d’Ivoire')).toBe("cote d’ivoire");
  });

  it('uses real Europe country names and assigns the right flag to each, leaving countries without a catalogue flag alone', async () => {
    const catalogue = await loadFlagCatalogue();
    const index = readJson<{ regions: { id: string; countries: string[] }[] }>('../public/library/index.json');
    const europe = index.regions.find((region) => region.id === 'europe')!.countries;
    const factions = europe.map((name, i) => ({ id: `f${i}`, name }));
    const matches = autoAssignFlags(factions, catalogue);
    const nameById = new Map(factions.map((faction) => [faction.id, faction.name]));
    const byName = new Map(matches.map((match) => [nameById.get(match.factionId), match.flagId]));
    for (const [name, flagId] of [
      ['España', 'world:esp'],
      ['Francia', 'world:fra'],
      ['Alemania', 'world:deu'],
      ['Italia', 'world:ita'],
      ['Portugal', 'world:prt'],
      ['Reino Unido', 'world:gbr'],
      ['Países Bajos', 'world:nld'],
      ['Bélgica', 'world:bel'],
      ['Suiza', 'world:che'],
      ['Austria', 'world:aut'],
      ['Suecia', 'world:swe'],
      ['Noruega', 'world:nor'],
      ['Dinamarca', 'world:dnk'],
      ['Polonia', 'world:pol'],
      ['Grecia', 'world:grc'],
      ['Irlanda', 'world:irl'],
      ['Islandia', 'world:isl'],
      ['Finlandia', 'world:fin'],
      ['Chequia', 'world:cze'],
      ['Hungría', 'world:hun'],
      ['Rumanía', 'world:rou'],
      ['Bulgaria', 'world:bgr'],
      ['Croacia', 'world:hrv'],
      ['Serbia', 'world:srb'],
      ['Ucrania', 'world:ukr'],
      ['Rusia', 'world:rus'],
      ['Macedonia del Norte', 'world:mkd'],
      ['Bosnia y Herzegovina', 'world:bih'],
      ['Kosovo', 'world:kos'],
      ['Mónaco', 'world:mco'],
      ['Vaticano', 'world:vat'],
    ] as const) {
      expect(byName.get(name), name).toBe(flagId);
    }
    for (const name of ['Islas Aland', 'Islas Feroe', 'Guernsey', 'Isla de Man', 'Jersey', 'Gibraltar']) {
      expect(byName.has(name), name).toBe(false);
    }
    expect(matches).toHaveLength(45);
  });

  it('assigns no flags to Spains autonomous communities (no wrong flags)', async () => {
    const catalogue = await loadFlagCatalogue();
    const spain = readJson<{ zones: { r: string }[] }>('../public/library/countries/ES.json');
    const names = [...new Set(spain.zones.map((zone) => zone.r))];
    expect(names).toContain('Galicia');
    expect(names).toContain('País Vasco');
    expect(names).toContain('Cataluña');
    const factions = names.map((name, i) => ({ id: `c${i}`, name }));
    expect(autoAssignFlags(factions, catalogue)).toStrictEqual([]);
  });

  it('matches a faction alias and never touches a faction that already has a flag', async () => {
    const catalogue = await loadFlagCatalogue();
    const factions = [
      { id: 'a', name: 'Reino de España', alias: 'España' },
      { id: 'b', name: 'España', flagId: 'custom-flag' },
      { id: 'c', name: 'Francia', hasFlag: true },
      { id: 'd', name: 'Francia', flag: 'slot-9' },
      { id: 'g', name: 'Italia', slotId: 's1' },
      { id: 'e', name: '  REINO   unido ' },
      { id: 'f', name: 'Reino de Francia' },
    ];
    expect(autoAssignFlags(factions, catalogue)).toStrictEqual([
      { factionId: 'a', flagId: 'world:esp' },
      { factionId: 'e', flagId: 'world:gbr' },
    ]);
  });

  it('assigns nothing when two catalogue flags match the same faction (doubt between several)', () => {
    const catalogue = [
      { id: 'one', group: 'world', name: 'Twinland' },
      { id: 'two', group: 'world', name: 'twinland' },
      { id: 'three', group: 'world', name: 'Other', alias: 'Shared' },
      { id: 'four', group: 'world', name: 'Another', aliases: ['shared'] },
      { id: 'five', group: 'world', name: 'Unique' },
    ];
    const factions = [
      { id: 'a', name: 'Twinland' },
      { id: 'b', name: 'Shared' },
      { id: 'c', name: 'Unique' },
    ];
    expect(autoAssignFlags(factions, catalogue)).toStrictEqual([{ factionId: 'c', flagId: 'five' }]);
  });
});

describe('spec 052 autoAssignFlags: current countries by default, historical only for that era', () => {
  it('uses current countries on a 1900 historical map and never the 1815 catalogue', async () => {
    const catalogue = await loadFlagCatalogue();
    const map = readJson<{ zones: { n: string; sn?: string }[] }>('../public/library/historical/1900-europe.json');
    const factions = map.zones.map((zone, i) => ({
      id: `h${i}`,
      name: zone.n,
      ...(zone.sn === undefined ? {} : { alias: zone.sn }),
    }));
    const matches = autoAssignFlags(factions, catalogue, { year: 1900 });
    const byName = new Map(matches.map((match) => [factions.find((f) => f.id === match.factionId)!.name, match.flagId]));
    expect(byName.get('Dinamarca')).toBe('world:dnk');
    expect(byName.get('Francia')).toBe('world:fra');
    expect(byName.get('Reino Unido')).toBe('world:gbr');
    expect(byName.get('Reino de España')).toBe('world:esp');
    expect(byName.get('Reino de Portugal')).toBe('world:prt');
    expect([...byName.values()].some((id) => id.startsWith('1815:'))).toBe(false);
  });

  it('uses the 1815 historical catalogue for a map of that era and keeps historical flags out by default', async () => {
    const catalogue = await loadFlagCatalogue();
    const factions = [
      { id: 'fra', name: 'Reino de Francia', alias: 'Francia' },
      { id: 'esp', name: 'Reino de España', alias: 'España' },
      { id: 'dnk', name: 'Reino de Dinamarca', alias: 'Dinamarca' },
      { id: 'gbr', name: 'Reino Unido', alias: 'United Kingdom' },
      { id: 'usa', name: 'Estados Unidos' },
    ];
    const open = autoAssignFlags(factions, catalogue, { year: 1815 });
    expect(open).toStrictEqual([
      { factionId: 'fra', flagId: '1815:fra' },
      { factionId: 'esp', flagId: '1815:esp' },
      { factionId: 'dnk', flagId: '1815:dnk' },
      { factionId: 'gbr', flagId: '1815:gbr' },
      { factionId: 'usa', flagId: '1815:usa' },
    ]);
    expect(autoAssignFlags(factions, catalogue, { historical: true })).toStrictEqual(open);
    const current = autoAssignFlags(factions, catalogue);
    expect(current.every((match) => match.flagId.startsWith('world:'))).toBe(true);
    expect(current.some((match) => match.flagId.startsWith('1815:'))).toBe(false);
  });
});

describe('spec 052 autoAssignFlags: doubtful region names and bare Congo', () => {
  const byName = (
    factions: readonly { readonly id: string; readonly name: string }[],
    matches: readonly { readonly factionId: string; readonly flagId: string }[],
  ): Map<string, string> => {
    const names = new Map(factions.map((faction) => [faction.id, faction.name]));
    return new Map(matches.map((match) => [names.get(match.factionId)!, match.flagId]));
  };
  const countries = (names: readonly string[]) => names.map((name, index) => ({ id: `c${index}`, name }));

  it('assigns Georgia and Luxemburgo on maps of current countries (Europe, Asia, 1900 Europe)', async () => {
    const catalogue = await loadFlagCatalogue();
    const index = readJson<{ regions: { id: string; countries: string[] }[] }>('../public/library/index.json');
    const europe = index.regions.find((region) => region.id === 'europe')!.countries;
    expect(europe).toContain('Luxemburgo');
    const europeFactions = countries(europe);
    expect(byName(europeFactions, autoAssignFlags(europeFactions, catalogue)).get('Luxemburgo')).toBe('world:lux');

    const asia = index.regions.find((region) => region.id === 'asia')!.countries;
    expect(asia).toContain('Georgia');
    const asiaFactions = countries(asia);
    expect(byName(asiaFactions, autoAssignFlags(asiaFactions, catalogue)).get('Georgia')).toBe('world:geo');

    const europeWithGeorgia = countries([...europe, 'Georgia']);
    expect(byName(europeWithGeorgia, autoAssignFlags(europeWithGeorgia, catalogue)).get('Georgia')).toBe('world:geo');

    const map1900 = readJson<{ zones: { n: string; sn?: string }[] }>('../public/library/historical/1900-europe.json');
    const factions1900 = map1900.zones.map((zone, index) => ({
      id: `h${index}`,
      name: zone.n,
      ...(zone.sn === undefined ? {} : { alias: zone.sn }),
    }));
    expect(byName(factions1900, autoAssignFlags(factions1900, catalogue, { year: 1900 })).get('Luxemburgo')).toBe('world:lux');
  });

  it('assigns Luxemburgo on a Benelux map of current countries', async () => {
    const catalogue = await loadFlagCatalogue();
    const factions = [
      { id: 'be', name: 'Bélgica' },
      { id: 'nl', name: 'Países Bajos' },
      { id: 'lu', name: 'Luxemburgo' },
    ];
    expect(autoAssignFlags(factions, catalogue)).toStrictEqual([
      { factionId: 'be', flagId: 'world:bel' },
      { factionId: 'nl', flagId: 'world:nld' },
      { factionId: 'lu', flagId: 'world:lux' },
    ]);
  });

  it('leaves Georgia, Luxemburgo, Granada, Níger, Santa Elena and the Northern Marianas without flags on subnational maps', async () => {
    const catalogue = await loadFlagCatalogue();
    const cases = [
      ['../public/library/countries/US.json', 'Georgia'],
      ['../public/library/countries/BE.json', 'Luxemburgo'],
      ['../public/library/countries/ES.json', 'Granada'],
      ['../public/library/countries/NI.json', 'Granada'],
      ['../public/library/countries/NG.json', 'Níger'],
      ['../public/library/countries/EC.json', 'Santa Elena'],
      ['../public/library/countries/MP.json', 'Islas Marianas del Norte'],
    ] as const;
    for (const [path, doubtful] of cases) {
      const zones = readJson<{ zones: { n: string }[] }>(path).zones;
      expect(zones.map((zone) => zone.n), path).toContain(doubtful);
      const factions = zones.map((zone, index) => ({ id: `z${index}`, name: zone.n }));
      expect(autoAssignFlags(factions, catalogue), path).toStrictEqual([]);
    }
  });

  it('leaves Guatemala provinces without a flag (the Guatemala department) but keeps Central America countries flagged', async () => {
    const catalogue = await loadFlagCatalogue();
    const zones = readJson<{ zones: { n: string }[] }>('../public/library/countries/GT.json').zones;
    const factions = zones.map((zone, i) => ({ id: `g${i}`, name: zone.n }));
    expect(factions.some((f) => f.name === 'Guatemala')).toBe(true);
    expect(autoAssignFlags(factions, catalogue)).toStrictEqual([]);

    const central = ['Belice', 'Guatemala', 'Honduras', 'El Salvador', 'Nicaragua', 'Costa Rica', 'Panamá'].map(
      (name, i) => ({ id: `c${i}`, name }),
    );
    expect(autoAssignFlags(central, catalogue)).toStrictEqual([
      { factionId: 'c0', flagId: 'world:blz' },
      { factionId: 'c1', flagId: 'world:gtm' },
      { factionId: 'c2', flagId: 'world:hnd' },
      { factionId: 'c3', flagId: 'world:slv' },
      { factionId: 'c4', flagId: 'world:nic' },
      { factionId: 'c5', flagId: 'world:cri' },
      { factionId: 'c6', flagId: 'world:pan' },
    ]);
  });

  it('leaves every country map by zones or regions of the real library without subnational country flags', async () => {
    const catalogue = await loadFlagCatalogue();
    const index = readJson<{ countries: { id: string }[] }>('../public/library/index.json');
    for (const { id } of index.countries) {
      const raw = readJson<{ zones: { n: string; r?: string }[] }>(`../public/library/countries/${id}.json`);
      const zones = raw.zones.map((zone, i) => ({ id: `z${i}`, name: zone.n }));
      expect(autoAssignFlags(zones, catalogue), `${id} zones`).toStrictEqual([]);
      const regions = [...new Set(raw.zones.map((zone) => zone.r).filter((r): r is string => r !== undefined))];
      if (regions.length > 0) {
        expect(autoAssignFlags(regions.map((name, i) => ({ id: `r${i}`, name })), catalogue), `${id} regions`).toStrictEqual([]);
      }
    }
  });

  it('leaves bare Congo without a flag and assigns both full country names', async () => {
    const catalogue = await loadFlagCatalogue();
    expect(autoAssignFlags([{ id: 'cg', name: 'Congo' }], catalogue)).toStrictEqual([]);
    const crowded = [{ id: 'cg', name: 'Congo' }, ...countries(['Francia', 'España', 'Italia', 'Portugal'])];
    expect(autoAssignFlags(crowded, catalogue).some((match) => match.factionId === 'cg')).toBe(false);
    const named = [
      { id: 'roc', name: 'República del Congo' },
      { id: 'drc', name: 'República Democrática del Congo' },
    ];
    expect(autoAssignFlags(named, catalogue)).toStrictEqual([
      { factionId: 'roc', flagId: 'world:cog' },
      { factionId: 'drc', flagId: 'world:cod' },
    ]);
  });
});

describe('spec 052 T4.9 autoAssignFlags: regional flags in the wizard', () => {
  const spainRegions = ['Álava', 'Almería', 'Asturias', 'Barcelona', 'Burgos', 'Cáceres', 'Cantabria', 'Ceuta', 'Guadalajara', 'La Rioja', 'Las Palmas', 'León', 'Lugo', 'Madrid', 'Murcia', 'Navarra', 'Palencia', 'Pontevedra', 'Segovia'];
  const factionsOf = (names: readonly string[]) => names.map((name, i) => ({ id: `f${i}`, name }));
  const byName = (factions: readonly { id: string; name: string }[], matches: readonly { factionId: string; flagId: string }[]) => {
    const names = new Map(factions.map((f) => [f.id, f.name]));
    return new Map(matches.map((m) => [names.get(m.factionId)!, m.flagId]));
  };
  const loadAll = async () => [...(await loadFlagCatalogue()), ...(await loadRegionalFlagCatalogue())];

  it('assigns regional flags when at least half of the factions match regions of one same country, then only that country', async () => {
    const all = await loadAll();
    const factions = factionsOf(spainRegions);
    const matches = autoAssignFlags(factions, all);
    expect(matches).toHaveLength(spainRegions.length);
    expect(matches.every((m) => m.flagId.startsWith('region:esp:'))).toBe(true);
    const map = byName(factions, matches);
    expect(map.get('Álava')).toBe('region:esp:alava');
    expect(map.get('Segovia')).toBe('region:esp:segovia');
    expect(map.get('Madrid')).toBe('region:esp:madrid');

    // Half exactly: 1 of 2 matches Spain, so only that country's regional flags are used; the other country keeps its world flag.
    const halfFactions = factionsOf(['Álava', 'Francia']);
    expect(autoAssignFlags(halfFactions, all)).toStrictEqual([
      { factionId: 'f0', flagId: 'region:esp:alava' },
      { factionId: 'f1', flagId: 'world:fra' },
    ]);

    // Less than half: two Spanish regions among ten other countries do not unlock Spanish regional flags on a countries map.
    const mixedFactions = factionsOf([
      'Álava',
      'Segovia',
      'Francia',
      'Alemania',
      'Italia',
      'Portugal',
      'Bélgica',
      'Países Bajos',
      'Austria',
      'Suecia',
    ]);
    const mixed = autoAssignFlags(mixedFactions, all);
    expect(mixed.some((m) => m.factionId === 'f0' || m.factionId === 'f1')).toBe(false);
    expect(byName(mixedFactions, mixed).get('Francia')).toBe('world:fra');

    // A faction that already has a flag is never touched, even when the country qualifies.
    const withExisting = [
      { id: 'f0', name: 'Álava', hasFlag: true },
      { id: 'f1', name: 'Segovia' },
    ];
    expect(autoAssignFlags(withExisting, all)).toStrictEqual([{ factionId: 'f1', flagId: 'region:esp:segovia' }]);
  }, 30_000);

  it('assigns territory entries on a countries map, but no subnational regions of countries with a world flag', async () => {
    const all = await loadAll();
    const countriesMap = factionsOf([
      'España',
      'Francia',
      'Alemania',
      'Italia',
      'Portugal',
      'Bélgica',
      'Países Bajos',
      'Austria',
      'Suecia',
      'Dinamarca',
      'Finlandia',
      'Noruega',
      'Irlanda',
      'Grecia',
      'Islas Feroe',
    ]);
    const matches = autoAssignFlags(countriesMap, all);
    const map = byName(countriesMap, matches);
    for (const name of ['España', 'Francia', 'Alemania', 'Italia', 'Portugal']) {
      expect(map.get(name), name).toMatch(/^world:/);
    }
    // Territory entries (countries without a world flag) may be assigned individually on a countries map.
    expect(map.get('Islas Feroe')).toMatch(/^region:fro:/);
    expect(matches.filter((m) => m.factionId !== 'f14' && !m.flagId.startsWith('world:'))).toStrictEqual([]);

    // Without half the factions matching one country's regions, a map of countries gets no subnational region flags.
    const mostlyCountries = factionsOf(['Álava', 'Segovia', 'Francia', 'Alemania', 'Italia', 'Portugal', 'Bélgica', 'Países Bajos', 'Austria', 'Suecia']);
    const mostlyCountriesMatches = autoAssignFlags(mostlyCountries, all);
    expect(mostlyCountriesMatches.some((m) => m.flagId.startsWith('region:'))).toBe(false);
    expect(byName(mostlyCountries, mostlyCountriesMatches).get('Suecia')).toBe('world:swe');
  }, 30_000);

  it('never uses regional flags with the historical option or for an era year', async () => {
    const all = await loadAll();
    const factions = factionsOf(spainRegions);
    expect(autoAssignFlags(factions, all, { historical: true }).filter((m) => m.flagId.startsWith('region:'))).toStrictEqual([]);
    expect(autoAssignFlags(factions, all, { year: 1815 }).filter((m) => m.flagId.startsWith('region:'))).toStrictEqual([]);
  }, 30_000);
});
