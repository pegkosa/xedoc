import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecretMasker, maskSecrets, SECRET_MASK } from '../src/engine/secrets';

const jwtPart = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

test('display masking covers API keys, Bearer tokens, AWS credentials and JWTs', () => {
  const jwt = `${jwtPart({ alg: 'HS256', typ: 'JWT' })}.${jwtPart({ sub: '123', iat: 1 })}.signature1234567890`;
  for (const secret of ['sk-1234567890abcdefghij', 'sk-proj-abcdefghijklmnop_123456', 'sk-svcacct-abcdefghijklmnop', 'AKIAABCDEFGHIJKLMNOP', 'ASIA1234567890ABCDEF', jwt]) {
    assert.equal(maskSecrets(`before ${secret} after`), `before ${SECRET_MASK} after`);
  }
  assert.equal(maskSecrets('Authorization: Bearer abc\nBearer abcdefghij+/='), `Authorization: Bearer ${SECRET_MASK}\nBearer ${SECRET_MASK}`);
  assert.equal(maskSecrets('{"authorization":"Bearer abc"}'), `{"authorization":"Bearer ${SECRET_MASK}"}`);
  assert.equal(maskSecrets(`JWT ${Buffer.from(' { "alg" : "HS256", "typ":"JWT" } ').toString('base64url')}.${jwtPart({ sub: 'whitespace-header' })}.signature123`), `JWT ${SECRET_MASK}`);
  assert.equal(maskSecrets('AWS_SECRET_ACCESS_KEY=Abc123/xyz+0987654321; ok'), `AWS_SECRET_ACCESS_KEY=${SECRET_MASK}; ok`);
  assert.equal(maskSecrets('aws_session_token="long session token"'), `aws_session_token="${SECRET_MASK}"`);
});

test('password redaction retains assignment syntax, handles JSON and incomplete streaming values', () => {
  const examples: [string, string][] = [
    ['password=hello&next=1', `password=${SECRET_MASK}&next=1`],
    ['PASSWORD = "two words"', `PASSWORD = "${SECRET_MASK}"`],
    ["password: 'two words'; next", `password: '${SECRET_MASK}'; next`],
    ['{"password":"escaped\\\"value", "ok":true}', `{"password":"${SECRET_MASK}", "ok":true}`],
    ['password="not finished', `password="${SECRET_MASK}"`],
    ['pwd=hello\npasswd=world', `pwd=${SECRET_MASK}\npasswd=${SECRET_MASK}`],
    ['password=`two words`', `password=\`${SECRET_MASK}\``],
    ['password=``two words with ` inside``', `password=\`\`${SECRET_MASK}\`\``],
  ];
  for (const [source, expected] of examples) {
    assert.equal(maskSecrets(source), expected);
    assert.equal(maskSecrets(expected), expected, 'repeated display/export masking is stable');
  }
});

test('private key bodies including incomplete streamed blocks are fully masked', () => {
  for (const kind of ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']) {
    assert.equal(maskSecrets(`before\n-----BEGIN ${kind}-----\nYWJjZGVm\n-----END ${kind}-----\nafter`), `before\n${SECRET_MASK}\nafter`);
    assert.equal(maskSecrets(`-----BEGIN ${kind}-----\nYWJj`), SECRET_MASK);
  }
  const publicKey = '-----BEGIN PUBLIC KEY-----\nYWJj\n-----END PUBLIC KEY-----';
  assert.equal(maskSecrets(publicKey), publicKey);
});

test('ordinary hashes, ids, public keys and prose do not trigger secret patterns', () => {
  const normal = [
    'sha256: 60dd3563027d5fe9863771cd137d3fa4ebff5266a5d902933cb0dc34f1a62945f',
    '019ad0f1-1f45-7001-8111-aabbccddeeff',
    'sk-short and task-sk-longbutnotakey12345 and Bearer tokens expire; Bearer authentication is supported',
    'AIDAABCDEFGHIJKLMNOP is an IAM user id; AROAABCDEFGHIJKLMNOP is a role id',
    'eyJub3RBbGciOiJub3QifQ.eyJzdWIiOiIxMjMifQ.signature123',
    'passwordless=true password_hint=example password=\nnext',
  ].join('\n');
  assert.equal(maskSecrets(normal), normal);
});

test('custom pattern compilation reports invalid settings, ignores empty matches and retains raw input', () => {
  const source = 'ID=INTERNAL-123 INTERNAL-456 password=secret';
  const masker = createSecretMasker(['INTERNAL-\\d+', '[', '^']);
  assert.deepEqual(masker.invalidPatterns, ['[']);
  assert.equal(masker.mask(source), `ID=${SECRET_MASK} ${SECRET_MASK} password=${SECRET_MASK}`);
  assert.equal(source, 'ID=INTERNAL-123 INTERNAL-456 password=secret');
  assert.equal(masker.mask('INTERNAL-789'), SECRET_MASK, 'global regex state does not carry between messages');
});
