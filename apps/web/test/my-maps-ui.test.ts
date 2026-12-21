import { describe, expect, it } from 'vitest';
import { chooseScene } from '../src/core/live-address';
import { STRINGS } from '../src/core/strings';
import { enter, type EnterActions } from '../src/ui/enter';
import accountControlSource from '../src/ui/account-control.ts?raw';
import myMapsSource from '../src/ui/my-maps.ts?raw';
import playCreateSource from '../src/ui/play-create.ts?raw';
import playLobbySource from '../src/ui/play-lobby.ts?raw';
import { codeOnly, languageViolations } from './helpers/scan';

function actions(): EnterActions & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    debug: undefined,
    live: (id) => void calls.push(`live:${id}`),
    message: (text) => void calls.push(`message:${text}`),
    start: () => void calls.push('start'),
    create: () => void calls.push('create'),
    importMap: (mapId) => void calls.push(mapId === undefined ? 'import' : `import:${mapId}`),
    maps: () => void calls.push('maps'),
    capture: () => void calls.push('capture'),
  };
}

describe('FR-954 FR-973 FR-975 Mis mapas, Create Match own maps and private lobby', () => {
  it('routes ?maps=1 and ?maps to the Mis mapas screen without altering existing routes', async () => {
    for (const dev of [true, false]) {
      for (const search of ['?maps=1', '?maps']) {
        expect(chooseScene(search, dev)).toStrictEqual({ kind: 'maps' });
        const a = actions();
        await enter(search, dev, a);
        expect(a.calls).toStrictEqual(['maps']);
      }
      expect(chooseScene('?start=1', dev)).toStrictEqual({ kind: 'start' });
      expect(chooseScene('?create=1', dev)).toStrictEqual({ kind: 'create' });
    }
  });

  it('hides Mis mapas and own-map creation when userMaps is off or signed out (FR-954)', () => {
    expect(accountControlSource).toContain('config.value.userMaps === true');
    expect(accountControlSource).toContain('if (userMaps)');
    expect(playCreateSource).toContain('read.value.signIn && read.value.userMaps === true');
    expect(playCreateSource).toContain('if (ownMaps !== undefined && ownMaps.length > 0)');
    expect(myMapsSource).toContain('!cfg.value.signIn || cfg.value.userMaps !== true');
  });

  it('shows delete confirmation explaining running and finished matches, and pending-edit discard', () => {
    expect(STRINGS.myMapsDeleteText).toContain('partidas en curso');
    expect(STRINGS.myMapsDeleteText).toContain('terminadas');
    expect(myMapsSource).toContain("'alertdialog'");
    expect(myMapsSource).toContain('net.deleteOwnMap(');
    expect(myMapsSource).toContain('net.discardOwnMapEdit(');
    expect(playCreateSource).toContain('deps.net.discardOwnMapEdit(');
    expect(playCreateSource).toContain('deps.net.createOnOwnMap(');
  });

  it('shows Solo con enlace in private-map lobbies and keeps Enlace publico for predefined maps', () => {
    expect(STRINGS.lobbyInvitePrivate).toBe('Solo con enlace');
    expect(STRINGS.lobbyInvitePublic).toBe('Enlace público');
    expect(playLobbySource).toContain('isUserMapId(read.value.mapId)');
    expect(playLobbySource).toContain('STRINGS.lobbyInvitePrivate');
    expect(playLobbySource).toContain('STRINGS.lobbyInvitePrivateHelp');
  });

  it('my-maps.ts has no direct fetch calls and no Spanish text literals outside STRINGS', () => {
    expect(codeOnly(myMapsSource)).not.toMatch(/\bfetch\s*\(/);
    expect(languageViolations(myMapsSource)).toStrictEqual([]);
  });
});
