// The one signed request of the backup: AWS Signature Version 4, checked against the examples AWS publishes.
import { describe, expect, it } from 'vitest';
import { MAX_PUT_BYTES, amzDate, authorizationOf, objectName, putObject } from '../src/service/backup-upload';

const EXAMPLE = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  amzDate: '20130524T000000Z',
};
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('the signature', () => {
  it('matches the "GET object" example of the S3 documentation', () => {
    const authorization = authorizationOf({
      ...EXAMPLE,
      method: 'GET',
      path: '/test.txt',
      headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY, 'x-amz-date': EXAMPLE.amzDate },
      payloadHash: EMPTY,
    });
    expect(authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('a backup over the single PUT limit is refused before anything is sent', async () => {
    let read = false;
    const body = (async function* () {
      read = true;
      yield new Uint8Array(1);
    })();
    const upload = putObject({ endpoint: 'http://127.0.0.1:9', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', key: 'k', size: MAX_PUT_BYTES + 1, body, now: 0, stallMs: 1_000, signal: new AbortController().signal });
    await expect(upload).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(read).toBe(false);
  });

  it('writes instants without a Date', () => {
    for (const ms of [0, 951_782_400_000, 1_700_000_000_000, 1_798_761_599_999, 4_107_542_400_000]) {
      expect(amzDate(ms)).toBe(new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, ''));
    }
    expect(objectName(1_700_000_000_000, new Uint8Array([0, 1, 2, 3, 4, 5, 254, 255]))).toBe('mbrg/20231114T221320Z-000102030405feff.mbrgbak');
  });
});
