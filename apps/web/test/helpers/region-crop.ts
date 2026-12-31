import { expectCropKeepsCandidatesConverted } from './crop-candidates';
import { convertRegion } from './region-converted';

/** Every absorption candidate and kept pixel is the same before and after a region map's final crop. */
export async function expectRegionCropKeepsCandidates(id: string, mode: 'countries' | 'provinces'): Promise<void> {
  const cropped = await convertRegion('current', id, mode);
  const full = await convertRegion('current', id, mode, { withoutCrop: true });
  expectCropKeepsCandidatesConverted(`${id}:${mode}`, cropped, full);
}
