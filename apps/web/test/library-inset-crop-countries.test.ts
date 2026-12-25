import { describe, it } from 'vitest';
import { expectCropKeepsCandidates } from './helpers/crop-candidates';

describe('library insets: the final crop keeps the absorption candidates', () => {
  it('keeps every absorption candidate before and after the final crop (the named countries)', async () => {
    await expectCropKeepsCandidates(['ES:c', 'PT:c', 'EC:c', 'FR:c']);
  }, 600_000);
});
