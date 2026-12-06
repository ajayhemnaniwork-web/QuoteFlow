import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpaqueToken, hashPassword, hashToken, isValidEmail, normalizeEmail, verifyPassword } from '../src/auth.js';

test('password hashes verify without storing plaintext and reject wrong passwords', async () => {
  const password = 'Correct Horse Battery 42!';
  const passwordHash = await hashPassword(password);
  assert.notEqual(passwordHash, password);
  assert.equal(await verifyPassword(password, passwordHash), true);
  assert.equal(await verifyPassword('wrong password', passwordHash), false);
});

test('invitation tokens are opaque and only their hash is persisted', () => {
  const token = createOpaqueToken();
  assert.ok(token.length >= 40);
  assert.notEqual(hashToken(token), token);
  assert.notEqual(hashToken(token), hashToken(createOpaqueToken()));
});

test('email addresses are normalized before account lookups', () => {
  assert.equal(normalizeEmail('  Estimator@Example.com '), 'estimator@example.com');
  assert.equal(isValidEmail('estimator@example.com'), true);
  assert.equal(isValidEmail('invalid-address'), false);
});
