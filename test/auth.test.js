const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { reset, seedProject, getStored, startServer, login } = require('./helpers/setup');

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });
beforeEach(reset);

function withEnv(vars, fn) {
  return async (t) => {
    const saved = {};
    for (const [k, v] of Object.entries(vars)) {
      saved[k] = process.env[k];
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    try { await fn(t); } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  };
}

for (const nodeEnv of [undefined, 'development']) {
  test(`write endpoints refuse requests without a session (NODE_ENV=${nodeEnv})`, withEnv({ NODE_ENV: nodeEnv }, async () => {
    const p = await seedProject({ title: 'Korunan', images: [{ url: 'u', filename: 'erdalkazan-projects/x' }] });
    const imageId = getStored(p._id).images[0]._id;

    const form = new FormData();
    form.append('title', 'Değişti');
    const attempts = [
      ['DELETE', `/api/projects/${p._id}`],
      ['DELETE', `/api/projects/${p._id}/images/${imageId}`],
      ['PUT', `/api/projects/${p._id}`, form],
      ['POST', '/api/projects', form],
    ];
    for (const [method, url, body] of attempts) {
      const res = await fetch(srv.base + url, { method, body });
      assert.equal(res.status, 401, `${method} ${url}`);
    }

    const stored = getStored(p._id);
    assert.equal(stored.title, 'Korunan');
    assert.equal(stored.images.length, 1);
    const all = await (await fetch(`${srv.base}/api/projects`)).json();
    assert.equal(all.length, 1);
  }));
}

test('check-auth reports unauthenticated without a session', withEnv({ NODE_ENV: undefined }, async () => {
  const res = await fetch(`${srv.base}/admin/check-auth`);
  assert.equal(res.status, 401);
}));

test('a token signed with a different secret is rejected', withEnv({ NODE_ENV: 'production' }, async () => {
  const p = await seedProject({ title: 'Korunan' });
  const forged = jwt.sign({ role: 'admin' }, 'tahmin-edilen-secret');

  const res = await fetch(`${srv.base}/api/projects/${p._id}`, { method: 'DELETE', headers: { cookie: `token=${forged}` } });

  assert.ok([401, 403].includes(res.status), `status ${res.status}`);
  assert.ok(getStored(p._id));
}));

test('a valid session can delete a project', async () => {
  const p = await seedProject({ title: 'Silinecek' });
  const cookie = await login(srv.base);

  const res = await fetch(`${srv.base}/api/projects/${p._id}`, { method: 'DELETE', headers: { cookie } });

  assert.equal(res.status, 200);
  assert.equal(getStored(p._id), null);
});

test('login accepts a bcrypt-hashed ADMIN_PASSWORD', withEnv({ ADMIN_PASSWORD: bcrypt.hashSync('gizli-sifre', 4) }, async () => {
  const hash = process.env.ADMIN_PASSWORD;
  const post = (password) => fetch(`${srv.base}/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  });

  assert.equal((await post('gizli-sifre')).status, 200);
  assert.equal((await post(hash)).status, 401, 'the hash itself must not work as a password');
}));

test('login without a JSON body is a failed login, not a server error', async () => {
  const res = await fetch(`${srv.base}/admin/login`, { method: 'POST' });
  assert.equal(res.status, 401);
});

for (const missing of ['ADMIN_PASSWORD', 'JWT_SECRET']) {
  test(`login issues no session when ${missing} is not configured`, withEnv({ [missing]: undefined }, async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await fetch(`${srv.base}/admin/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'dogru-sifre' }),
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('set-cookie'), null);
  }));
}

test('a session stops working after logout', async () => {
  const cookie = await login(srv.base);
  const before = await fetch(`${srv.base}/admin/check-auth`, { headers: { Cookie: cookie } });
  assert.equal(before.status, 200);

  const out = await fetch(`${srv.base}/admin/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(out.status, 200);

  const after = await fetch(`${srv.base}/admin/check-auth`, { headers: { Cookie: cookie } });
  assert.equal(after.status, 401);
  const write = await fetch(`${srv.base}/api/projects/507f1f77bcf86cd799439011`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(write.status, 401);
});

test('logging out one session leaves another session working', async () => {
  const first = await login(srv.base);
  const second = await login(srv.base);
  await fetch(`${srv.base}/admin/logout`, { method: 'POST', headers: { Cookie: first } });

  const res = await fetch(`${srv.base}/admin/check-auth`, { headers: { Cookie: second } });
  assert.equal(res.status, 200);
});

test('logout with an invalid or missing session still succeeds', async () => {
  const expired = jwt.sign({ role: 'admin', jti: 'eski' }, process.env.JWT_SECRET, { expiresIn: -10 });
  for (const headers of [{ Cookie: 'token=bozuk-deger' }, { Cookie: `token=${expired}` }, {}]) {
    const res = await fetch(`${srv.base}/admin/logout`, { method: 'POST', headers });
    assert.equal(res.status, 200);
  }
});

test('a session token without an id is not accepted', async () => {
  const legacy = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
  const res = await fetch(`${srv.base}/admin/check-auth`, { headers: { Cookie: `token=${legacy}` } });
  assert.equal(res.status, 401);
});
