import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCloudinaryPublicId } from '../../lib/cloudinaryAdmin';

test('extracts public ids from plain, versioned, and transformed delivery URLs', () => {
  assert.equal(
    extractCloudinaryPublicId('https://res.cloudinary.com/demo/image/upload/v1784037240/zibara/abc123.jpg'),
    'zibara/abc123',
  );
  assert.equal(
    extractCloudinaryPublicId('https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:good,w_960,c_limit/v1784037240/zibara/admin/xyz.webp'),
    'zibara/admin/xyz',
  );
  assert.equal(
    extractCloudinaryPublicId('https://res.cloudinary.com/demo/image/upload/zibara/no-version.png'),
    'zibara/no-version',
  );
  assert.equal(
    extractCloudinaryPublicId('https://res.cloudinary.com/demo/image/upload/v1/zibara/query.jpg?_a=1'),
    'zibara/query',
  );
  assert.equal(extractCloudinaryPublicId('https://example.com/not-cloudinary.jpg'), null);
});
