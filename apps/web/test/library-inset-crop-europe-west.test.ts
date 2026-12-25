import { describe, it } from 'vitest';
import { expectCropKeepsCandidates } from './helpers/crop-candidates';

describe('library insets: the final crop keeps the absorption candidates', () => {
  it('keeps every absorption candidate before and after the final crop (Europe West)', async () => {
    await expectCropKeepsCandidates(['europe-west:provinces']);
  }, 600_000);
});
