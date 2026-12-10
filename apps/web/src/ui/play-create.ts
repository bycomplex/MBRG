// The dedicated match creation screen (spec 013 FR-393..FR-395, spec 046 FR-795..FR-798):
// visual cartographic map catalog + right-hand pace & launch rail, preserving idempotent retry and form state on failure.
// The host token goes to the browser storage and nowhere else; the operator credential is never read here.
import type { PublicConfig } from '@mbrg/protocol';
import { mapCatalogCard, type MapCounts } from '../core/map-catalog';
import { PACES, createBody, createFailure, createOptions, durationText, paceTiming, type Pace } from '../core/play-forms';
import { saveHost, type StorageLike } from '../core/play-token';
import { STRINGS, fillTemplate } from '../core/strings';
import type { PlayNet } from './live-net';
import { button, h } from './play-dom';

export interface CreateDeps {
  readonly net: PlayNet;
  readonly storage: StorageLike;
  /** A new request id for a creation attempt (reused while the choice does not change, so a retry is the same request). */
  readonly makeId: () => string;
  readonly onCreated: (matchId: string) => void;
}

export function mountCreate(parent: HTMLElement, deps: CreateDeps): void {
  const section = h('div', 'hud-create', parent);
  const body = h('div', '', section);
  const problem = h('div', 'hud-messages', section);
  problem.setAttribute('role', 'alert');

  const load = (): void => {
    body.replaceChildren();
    problem.textContent = '';
    h('p', 'hud-note', body).textContent = STRINGS.createLoading;
    void deps.net.config().then((read) => {
      body.replaceChildren();
      if (!read.ok) {
        h('p', 'hud-messages', body).textContent = STRINGS.createConfigFailed;
        button(body, STRINGS.createRetry, load);
        return;
      }
      form(body, problem, read.value, deps);
    });
  };
  load();
}

function form(body: HTMLElement, problem: HTMLElement, config: PublicConfig, deps: CreateDeps): void {
  const options = createOptions(config);
  if (!options.enabled || options.maps.length === 0) {
    h('p', 'hud-note', body).textContent = STRINGS.createOff;
    return;
  }

  let selectedMap = options.maps[0]!;
  let pace: Pace = 'normal';
  const countsByMap = new Map<string, MapCounts>();

  const layout = h('div', 'create-layout', body);
  const catalog = h('section', 'create-catalog', layout);
  const catHead = h('div', 'create-catalog-head', catalog);
  h('span', 'create-catalog-label', catHead).textContent = STRINGS.createCatalogHeading;
  h('span', 'create-catalog-label hud-num', catHead).textContent =
    options.maps.length === 1
      ? STRINGS.createCatalogCountOne
      : fillTemplate(STRINGS.createCatalogCount, { count: options.maps.length });

  const grid = h('div', 'create-grid', catalog);
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', STRINGS.createMap);

  const rail = h('aside', 'create-rail', layout);
  const railTop = h('div', 'create-rail-top', rail);

  const selectedBlock = h('div', 'hud-field', railTop);
  h('span', '', selectedBlock).textContent = STRINGS.createSelectedMap;
  const selectedBox = h('div', 'create-selected', selectedBlock);
  const selectedName = h('div', 'create-selected-name', selectedBox);
  const selectedStats = h('div', 'create-selected-stats hud-num', selectedBox);

  const paceBox = h('div', 'hud-field', railTop);
  h('span', '', paceBox).textContent = STRINGS.createPace;
  const choices = h('div', 'hud-choices', paceBox);
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', STRINGS.createPace);
  const line = h('div', 'hud-note', paceBox);
  const durationLine = h('div', 'hud-note', paceBox);

  const marks = new Map<Pace, HTMLButtonElement>();
  const cardNodes = new Map<string, HTMLButtonElement>();

  const paintCards = (): void => {
    const interval = paceTiming(pace, config).i;
    grid.replaceChildren();
    cardNodes.clear();
    for (const id of options.maps) {
      const card = mapCatalogCard(id, countsByMap.get(id), interval);
      const node = h('button', 'create-card', grid) as HTMLButtonElement;
      node.type = 'button';
      node.setAttribute('aria-pressed', String(id === selectedMap));
      const thumb = h('div', 'create-thumb', node);
      if (card.thumbnailUrl !== undefined) {
        const img = document.createElement('img');
        img.src = card.thumbnailUrl;
        img.alt = card.name;
        thumb.append(img);
      }
      if (card.tag !== undefined) h('span', 'create-thumb-tag', thumb).textContent = card.tag;
      const info = h('div', 'create-card-info', node);
      h('span', 'create-card-name', info).textContent = card.name;
      const meta = h('div', 'create-card-meta hud-num', info);
      if (card.factions !== undefined) {
        h('span', '', meta).textContent = fillTemplate(STRINGS.createFactionsCount, { count: card.factions });
      }
      if (card.estimatedDuration !== undefined) {
        h('span', '', meta).textContent = card.estimatedDuration;
      }
      node.addEventListener('click', () => {
        selectedMap = id;
        refresh();
      });
      cardNodes.set(id, node);
    }
  };

  const refresh = (): void => {
    const interval = paceTiming(pace, config).i;
    for (const [id, node] of marks) node.setAttribute('aria-pressed', String(id === pace));
    for (const [id, node] of cardNodes) node.setAttribute('aria-pressed', String(id === selectedMap));
    const active = mapCatalogCard(selectedMap, countsByMap.get(selectedMap), interval);
    selectedName.textContent = active.name;
    selectedStats.textContent =
      active.factions !== undefined && active.rounds !== undefined
        ? fillTemplate(STRINGS.createSelectedStats, { count: active.factions, total: active.rounds })
        : STRINGS.createText;
    line.textContent = fillTemplate(STRINGS.createPaceLine, { time: durationText(interval) });
    durationLine.textContent =
      active.estimatedDuration !== undefined
        ? fillTemplate(STRINGS.createDurationApprox, { time: active.estimatedDuration })
        : '';
  };

  for (const entry of PACES) {
    marks.set(
      entry.id,
      button(
        choices,
        entry.label,
        () => {
          pace = entry.id;
          paintCards();
          refresh();
        },
        'hud-btn hud-choice',
      ),
    );
  }

  paintCards();
  refresh();

  // Optional enrichment: fetch public map.json counts in the background; graceful fallback if unavailable (FR-796).
  if (deps.net.mapCounts !== undefined) {
    for (const id of options.maps) {
      void deps.net.mapCounts(id).then((counts) => {
        if (counts === undefined) return;
        countsByMap.set(id, counts);
        paintCards();
        refresh();
      });
    }
  }

  let attempt: { readonly key: string; readonly requestId: string } | undefined;
  const create = button(
    rail,
    STRINGS.createButton,
    () => {
      problem.textContent = '';
      // The same choice is the same request (a retry after a network failure is answered from the server's memo).
      const key = `${selectedMap}|${pace}`;
      attempt = attempt !== undefined && attempt.key === key ? attempt : { key, requestId: deps.makeId() };
      create.disabled = true;
      create.textContent = STRINGS.createWorking;
      void deps.net.create(createBody({ mapId: selectedMap, pace, config, requestId: attempt.requestId })).then((read) => {
        create.disabled = false;
        create.textContent = STRINGS.createButton;
        if (!read.ok) {
          // The form keeps its values: nothing is rebuilt.
          problem.textContent = createFailure(read.outcome, read.retryAfter);
          return;
        }
        saveHost(deps.storage, read.value.matchId, read.value.hostToken);
        deps.onCreated(read.value.matchId);
      });
    },
    'hud-btn primary create-submit',
  );
}
