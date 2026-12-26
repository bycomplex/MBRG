import { describe, it } from 'vitest';
import { expectCropKeepsCandidates } from './helpers/crop-candidates';

describe('library insets: the final crop keeps the absorption candidates', () => {
  it('keeps every absorption candidate before and after the final crop (South Africa, Australia and Europe South)', async () => {
    await expectCropKeepsCandidates(['africa-south:provinces', 'oceania-australia:countries', 'europe-south:provinces']);
  }, 600_000);
});
