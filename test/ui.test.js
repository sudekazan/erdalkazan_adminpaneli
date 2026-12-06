// Browser tests for the admin panel and the public site. They need Playwright
// with Chromium; where it is not installed the whole file is skipped.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { reset, seedProject, getStored, startServer, login } = require('./helpers/setup');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped below */ }
const skip = chromium ? false : 'Playwright yüklü değil';

let srv;
let browser;
before(async () => {
  if (skip) return;
  srv = await startServer();
  browser = await chromium.launch();
});
after(async () => {
  if (skip) return;
  await browser.close();
  await srv.close();
});
beforeEach(reset);

// A page whose external requests (CDN fonts, Cloudinary images) are answered
// locally, so tests do not depend on the network.
async function newPage({ loggedIn = false, viewport = { width: 1280, height: 800 }, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, hasTouch });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 204, body: '' }));
  if (loggedIn) {
    const [name, value] = (await login(srv.base)).split('=');
    await context.addCookies([{ name, value, url: srv.base }]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(5000); // fail fast instead of hitting the file timeout
  page.dialogs = [];
  page.leaveWarnings = 0;
  page.on('dialog', (d) => {
    // "Sayfadan ayrıl" uyarısı sayılır ve kabul edilir, böylece gezinme sürer.
    if (d.type() === 'beforeunload') { page.leaveWarnings += 1; d.accept(); return; }
    page.dialogs.push(d.message());
    d.dismiss();
  });
  return page;
}

// Each payload sets window.__xss if the page turns data into markup.
const hostile = {
  title: '<img src=x onerror="window.__xss=\'title\'">Başlık',
  description: '<img src=x onerror="window.__xss=\'desc\'">ilk satır\nikinci satır',
  images: [{
    url: 'https://res.cloudinary.com/demo/a.jpg" onerror="window.__xss=\'url\'" x="',
    filename: 'erdalkazan-projects/a" onerror="window.__xss=\'filename\'" x="',
  }],
};

test('public homepage shows project text literally without running it', { skip }, async () => {
  await seedProject(hostile);
  const page = await newPage();
  await page.goto(`${srv.base}/`);
  await page.locator('.project-card h3').waitFor();
  await page.waitForTimeout(300); // let any injected onerror handlers fire

  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.locator('.project-card h3').textContent(), hostile.title);
  assert.equal(
    await page.locator('.project-description').innerText(),
    '<img src=x onerror="window.__xss=\'desc\'">ilk satır\nikinci satır',
  );
  await page.context().close();
});

test('admin project list shows titles literally without running them', { skip }, async () => {
  await seedProject(hostile);
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/`);
  await page.locator('.project-card h3').waitFor();
  await page.waitForTimeout(300);

  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.locator('.project-card h3').textContent(), hostile.title);
  await page.context().close();
});

test('edit page shows existing images without running injected attributes', { skip }, async () => {
  const p = await seedProject(hostile);
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  await page.locator('.image-preview').first().waitFor();
  await page.waitForTimeout(300);

  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.inputValue('#title'), hostile.title);
  await page.context().close();
});

const MB = 1024 * 1024;
const upload = (name, size = 2048, mimeType = 'image/jpeg') => ({ name, mimeType, buffer: Buffer.alloc(size, name) });

// Names of the files a multipart request body carries.
function uploadedNames(request) {
  const body = request.postDataBuffer().toString('latin1');
  return [...body.matchAll(/name="images"; filename="([^"]+)"/g)].map((m) => m[1]);
}

async function removePreview(page, name) {
  const preview = page.locator('.image-preview', { has: page.locator(`img[alt="${name}"]`) });
  await preview.hover();
  await preview.locator('.remove-image').click();
}

test('new project page: removing a preview drops exactly that file', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/new.html`);
  await page.fill('#title', 'Yeni proje');
  // A larger first file finishes reading last, which used to scramble the order.
  await page.setInputFiles('#imageUpload', [upload('a.jpg', 3 * MB), upload('b.jpg'), upload('c.jpg')]);
  await page.waitForFunction(() => document.querySelectorAll('.image-preview').length === 3, null, { timeout: 5000 });

  await removePreview(page, 'b.jpg');
  const request = page.waitForRequest((r) => r.url().endsWith('/api/projects') && r.method() === 'POST');
  await page.click('button[type="submit"]');

  assert.deepEqual(uploadedNames(await request), ['a.jpg', 'c.jpg']);
  await page.context().close();
});

for (const [label, files] of [
  ['a file over 10 MB', [upload('dev.jpg', 10 * MB + 1)]],
  ['an unsupported type', [upload('anim.gif', 2048, 'image/gif')]],
  ['more than 10 files', Array.from({ length: 11 }, (_, i) => upload(`g${i}.jpg`))],
]) {
  test(`new project page refuses ${label} before uploading`, { skip }, async () => {
    const page = await newPage({ loggedIn: true });
    await page.goto(`${srv.base}/admin/new.html`);
    await page.setInputFiles('#imageUpload', files);

    await page.locator('#errorModal').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('.image-preview').count(), 0);
    await page.context().close();
  });
}

test('edit page: removing a new image preview keeps existing images and the other new file', { skip }, async () => {
  const p = await seedProject({
    title: 'Var olan',
    images: [{ url: 'https://res.cloudinary.com/demo/image/upload/v1/erdalkazan-projects/aaa.jpg', filename: 'erdalkazan-projects/aaa' }],
  });
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  await page.locator('.image-preview').first().waitFor();
  await page.setInputFiles('#imageUpload', [upload('x.jpg', 3 * MB), upload('y.jpg')]);
  await page.waitForFunction(() => document.querySelectorAll('.image-preview').length === 3, null, { timeout: 5000 });

  await removePreview(page, 'x.jpg');
  const request = page.waitForRequest((r) => r.url().includes(`/api/projects/${p._id}`) && r.method() === 'PUT');
  await page.click('button[type="submit"]');

  assert.deepEqual(uploadedNames(await request), ['y.jpg']);
  await page.waitForURL(/\/admin\/?$/, { timeout: 5000 });
  assert.deepEqual(
    getStored(p._id).images.map((i) => i.filename),
    ['erdalkazan-projects/aaa', 'erdalkazan-projects/fake1'],
  );
  await page.context().close();
});

test('edit page deletes an existing image', { skip }, async () => {
  const p = await seedProject({
    title: 'Görselli',
    images: [
      { url: 'https://res.cloudinary.com/demo/image/upload/v1/erdalkazan-projects/aaa.jpg', filename: 'erdalkazan-projects/aaa' },
      { url: 'https://res.cloudinary.com/demo/image/upload/v1/erdalkazan-projects/bbb.jpg', filename: 'erdalkazan-projects/bbb' },
    ],
  });
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  await page.locator('.image-preview').first().waitFor();

  await page.locator('.image-preview').first().hover();
  await page.locator('.image-preview .remove-image').first().click();
  await page.locator('#confirmDeleteImage').click();

  await page.waitForFunction(() => document.querySelectorAll('.image-preview').length === 1, null, { timeout: 5000 });
  assert.deepEqual(getStored(p._id).images.map((i) => i.filename), ['erdalkazan-projects/bbb']);
  await page.context().close();
});

test('login page: the password field lines up with the login button', { skip }, async () => {
  const page = await newPage();
  await page.goto(`${srv.base}/admin/login.html`);

  const input = await page.locator('#password').boundingBox();
  const button = await page.locator('button[type="submit"]').boundingBox();
  assert.equal(Math.round(input.x + input.width), Math.round(button.x + button.width));
  await page.context().close();
});

test('homepage on a phone: the menu can be opened and leads to the sections', { skip }, async () => {
  const page = await newPage({ viewport: { width: 375, height: 740 } });
  await page.goto(`${srv.base}/`);
  const projectsLink = page.getByRole('link', { name: 'Projeler' });
  assert.equal(await projectsLink.isVisible(), false);

  await page.getByRole('button', { name: /menü/i }).click();
  await projectsLink.click();

  await page.waitForFunction(() => location.hash === '#projeler');
  assert.equal(await projectsLink.isVisible(), false, 'menu closes after choosing a section');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375, 'no sideways scrolling');
  await page.context().close();
});

test('homepage: in-page links have targets and icon-only controls have names', { skip }, async () => {
  await seedProject({ title: 'İki görselli', images: [{ url: 'https://x/1.jpg', filename: 'a' }, { url: 'https://x/2.jpg', filename: 'b' }] });
  const page = await newPage();
  await page.goto(`${srv.base}/`);
  await page.locator('.project-card').waitFor();

  const missingTargets = await page.$$eval('a[href^="#"]', (links) => links
    .map((a) => a.getAttribute('href'))
    .filter((href) => href.length > 1 && !document.getElementById(href.slice(1))));
  assert.deepEqual(missingTargets, []);

  const unnamed = await page.$$eval('a, button', (els) => els
    .filter((el) => !(el.textContent.trim() || el.getAttribute('aria-label') || el.getAttribute('title')))
    .map((el) => el.outerHTML.slice(0, 80)));
  assert.deepEqual(unnamed, []);
  await page.context().close();
});

test('homepage requests Cloudinary images in an optimized size and format', { skip }, async () => {
  await seedProject({
    title: 'Optimize',
    images: [
      { url: 'https://res.cloudinary.com/demo/image/upload/v1712/erdalkazan-projects/abc.jpg', filename: 'erdalkazan-projects/abc' },
      { url: 'https://example.com/baska.jpg', filename: 'x' },
    ],
  });
  const page = await newPage();
  await page.goto(`${srv.base}/`);
  await page.locator('.slider-image').first().waitFor({ state: 'attached' });

  const srcs = await page.$$eval('.slider-image', (imgs) => imgs.map((i) => i.getAttribute('src')));
  assert.deepEqual(srcs, [
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_1200/v1712/erdalkazan-projects/abc.jpg',
    'https://example.com/baska.jpg',
  ]);
  await page.context().close();
});

test('homepage: a project without images shows no empty image area', { skip }, async () => {
  await seedProject({ title: 'Görselsiz', description: 'Sadece metin' });
  const page = await newPage();
  await page.goto(`${srv.base}/`);
  await page.locator('.project-card').waitFor();

  assert.equal(await page.locator('.project-card .project-slider').count(), 0);
  await page.context().close();
});

test('edit page explains when the project does not exist', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html?id=507f1f77bcf86cd799439011`);

  await page.locator('#errorModal').waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await page.locator('#errorMessage').textContent(), /bulunamadı/i);
  await page.context().close();
});

test('edit page on a phone: the delete button of an existing image is visible', { skip }, async () => {
  const p = await seedProject({
    title: 'Telefonda',
    images: [{ url: 'https://res.cloudinary.com/demo/image/upload/v1/erdalkazan-projects/aaa.jpg', filename: 'erdalkazan-projects/aaa' }],
  });
  const page = await newPage({ loggedIn: true, viewport: { width: 375, height: 800 }, hasTouch: true });
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  const button = page.locator('.remove-image').first();
  await button.waitFor();

  assert.equal(await button.evaluate((el) => getComputedStyle(el).opacity), '1');
  const box = await button.boundingBox();
  assert.ok(box.width >= 40 && box.height >= 40, `touch target ${box.width}x${box.height}`);
  await page.context().close();
});

test('edit page: the delete button of an image appears when reached with the keyboard', { skip }, async () => {
  const p = await seedProject({
    title: 'Klavye',
    images: [{ url: 'https://res.cloudinary.com/demo/image/upload/v1/erdalkazan-projects/aaa.jpg', filename: 'erdalkazan-projects/aaa' }],
  });
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  const button = page.locator('.remove-image').first();
  await button.waitFor();
  await button.focus();
  await page.waitForTimeout(400); // let the fade-in transition finish

  assert.equal(await button.evaluate((el) => getComputedStyle(el).opacity), '1');
  await page.context().close();
});

async function openDeleteDialog(page) {
  await page.goto(`${srv.base}/admin/`);
  await page.locator('.project-card .btn-delete').first().click();
  await page.locator('#deleteModal').waitFor({ state: 'visible' });
}

test('admin list: clicking delete twice sends one request', { skip }, async () => {
  await seedProject({ title: 'Silinecek' });
  const page = await newPage({ loggedIn: true });
  let deletes = 0;
  page.on('request', (r) => { if (r.method() === 'DELETE' && /\/api\/projects\/[^/]+$/.test(r.url())) deletes += 1; });
  await openDeleteDialog(page);

  await page.locator('#confirmDelete').dblclick();
  await page.locator('#deleteModal').waitFor({ state: 'hidden', timeout: 5000 });
  await page.waitForTimeout(200);

  assert.equal(deletes, 1);
  assert.deepEqual(page.dialogs, []);
  await page.context().close();
});

test('admin list: the delete dialog closes with Escape and has a dialog role', { skip }, async () => {
  await seedProject({ title: 'Kalacak' });
  const page = await newPage({ loggedIn: true });
  await openDeleteDialog(page);

  const content = page.locator('#deleteModal .modal-content');
  assert.equal(await content.getAttribute('role'), 'dialog');
  assert.equal(await content.getAttribute('aria-modal'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cancelDelete');

  await page.keyboard.press('Escape');
  await page.locator('#deleteModal').waitFor({ state: 'hidden', timeout: 2000 });
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('btn-delete')), true,
    'focus returns to the delete button that opened the dialog');
  await page.context().close();
});

test('admin list: a failed delete shows the server message and re-enables the button', { skip }, async () => {
  await seedProject({ title: 'Silinemeyen' });
  const page = await newPage({ loggedIn: true });
  await page.route(/\/api\/projects\/[^/]+$/, (route) => (route.request().method() === 'DELETE'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"Proje silinemedi"}' })
    : route.continue()));
  await openDeleteDialog(page);

  await page.locator('#confirmDelete').click();
  await page.locator('#deleteError').getByText('Proje silinemedi').waitFor({ timeout: 5000 });

  assert.equal(await page.locator('#deleteModal').isVisible(), true);
  assert.equal(await page.locator('#confirmDelete').isEnabled(), true);
  assert.deepEqual(page.dialogs, []);
  await page.context().close();
});

test('new project page shows upload progress while saving', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.route(/\/api\/projects$/, async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await page.goto(`${srv.base}/admin/new.html`);
  await page.fill('#title', 'İlerlemeli');
  await page.setInputFiles('#imageUpload', [upload('a.jpg')]);
  await page.click('button[type="submit"]');

  await page.locator('progress#uploadProgress').waitFor({ state: 'visible', timeout: 2000 });
  await page.waitForURL(/\/admin\/?$/, { timeout: 5000 });
  await page.context().close();
});

test('new project page: a dropped connection re-enables saving and explains why', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.route(/\/api\/projects$/, (route) => route.abort());
  await page.goto(`${srv.base}/admin/new.html`);
  await page.fill('#title', 'Kopan bağlantı');
  await page.click('button[type="submit"]');

  await page.locator('#errorModal').waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await page.locator('#errorMessage').textContent(), /Bağlantı kesildi/);
  assert.equal(await page.locator('button[type="submit"]').isEnabled(), true);
  assert.equal(await page.locator('#uploadProgress').isVisible(), false);
  await page.context().close();
});

async function openEditPage(page) {
  const p = await seedProject({ title: 'Eski başlık' });
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  await page.waitForFunction(() => document.getElementById('title').value === 'Eski başlık');
  return p;
}

test('edit page warns before leaving with unsaved changes', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await openEditPage(page);
  await page.click('#title');
  await page.keyboard.type(' yeni');

  await page.click('a[href="/admin"]');
  await page.waitForURL(/\/admin\/?$/, { timeout: 5000 });
  assert.equal(page.leaveWarnings, 1);
  await page.context().close();
});

test('edit page does not warn when nothing changed', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await openEditPage(page);
  await page.click('#title');

  await page.click('a[href="/admin"]');
  await page.waitForURL(/\/admin\/?$/, { timeout: 5000 });
  assert.equal(page.leaveWarnings, 0);
  await page.context().close();
});

test('edit page does not warn after a successful save', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  const p = await openEditPage(page);
  await page.click('#title');
  await page.keyboard.type(' yeni');

  await page.click('button[type="submit"]');
  await page.waitForURL(/\/admin\/?$/, { timeout: 5000 });
  assert.equal(page.leaveWarnings, 0);
  assert.equal(getStored(p._id).title, 'Eski başlık yeni');
  await page.context().close();
});

test('login page: the button shows progress and the field is ready to type', { skip }, async () => {
  const page = await newPage();
  await page.route(/\/admin\/login$/, async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await page.goto(`${srv.base}/admin/login.html`);

  await page.waitForFunction(() => document.activeElement.id === 'password', null, { timeout: 2000 });
  assert.equal(await page.locator('#password').getAttribute('autocomplete'), 'current-password');
  assert.equal(await page.locator('#error').getAttribute('role'), 'alert');

  await page.keyboard.type('yanlis-sifre');
  await page.keyboard.press('Enter');
  const button = page.locator('button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('button[type="submit"]').disabled, null, { timeout: 2000 });
  assert.equal((await button.textContent()).trim(), 'Giriş yapılıyor...');

  await page.locator('#error').getByText(/./).waitFor({ timeout: 5000 });
  assert.equal(await button.isEnabled(), true);
  assert.equal((await button.textContent()).trim(), 'Giriş Yap');
  await page.context().close();
});

test("edit page shows the server's reason when an image cannot be deleted", { skip }, async () => {
  const p = await seedProject({
    title: 'Görsel hatası',
    images: [{ url: 'https://res.cloudinary.com/demo/image/upload/v1/erdalkazan-projects/aaa.jpg', filename: 'erdalkazan-projects/aaa' }],
  });
  const page = await newPage({ loggedIn: true });
  await page.route(/\/images\/[^/]+$/, (route) => route.fulfill({
    status: 404, contentType: 'application/json', body: '{"message":"Görsel bulunamadı"}',
  }));
  await page.goto(`${srv.base}/admin/edit.html?id=${p._id}`);
  const remove = page.locator('.image-preview .remove-image').first();
  await remove.waitFor();
  await remove.focus();
  await remove.click();

  const dialog = page.locator('#deleteImageModal .modal-content');
  assert.equal(await dialog.getAttribute('role'), 'dialog');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cancelDeleteImage');
  await page.locator('#confirmDeleteImage').click();

  await page.locator('#errorModal').waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await page.locator('#errorMessage').textContent(), 'Görsel bulunamadı');
  assert.equal(await page.locator('#closeErrorModal').textContent(), 'Kapat');
  await page.context().close();
});

test('edit page without an id explains the problem instead of an alert', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html`);

  await page.locator('#errorModal').waitFor({ state: 'visible', timeout: 5000 });
  assert.deepEqual(page.dialogs, []);
  assert.match(await page.locator('#errorMessage').textContent(), /Proje seçilmedi/);
  assert.equal(await page.locator('#errorModal a[href="/admin"]').textContent(), 'Projelere dön');
  await page.context().close();
});

const threeImages = ['a', 'b', 'c'].map((n) => ({ url: `https://x/${n}.jpg`, filename: n }));
const activeImage = (page) => page.$eval('.slider-image.active', (img) => img.getAttribute('src'));

test('homepage slider shows a counter and moves with arrow keys', { skip }, async () => {
  await seedProject({ title: 'Üç görsel', images: threeImages });
  const page = await newPage();
  await page.goto(`${srv.base}/`);
  const counter = page.locator('.slider-counter');
  await counter.waitFor();
  assert.equal(await counter.textContent(), '1 / 3');

  const slider = page.locator('.slider-container');
  assert.equal(await slider.getAttribute('aria-label'), 'Üç görsel görselleri');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await counter.textContent(), '2 / 3');
  assert.equal(await activeImage(page), 'https://x/b.jpg');

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await counter.textContent(), '3 / 3');
  await page.context().close();
});

test('homepage slider moves with a swipe on a phone', { skip }, async () => {
  await seedProject({ title: 'Kaydırmalı', images: threeImages });
  const page = await newPage({ viewport: { width: 375, height: 740 }, hasTouch: true });
  await page.goto(`${srv.base}/`);
  await page.locator('.slider-counter').waitFor();

  const swipe = (fromX, toX) => page.locator('.slider-container').evaluate((el, [a, b]) => {
    const touch = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 200 });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(a)], changedTouches: [touch(a)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(b)] }));
  }, [fromX, toX]);

  await swipe(300, 100);
  assert.equal(await page.locator('.slider-counter').textContent(), '2 / 3');
  await swipe(200, 180); // too short to count as a swipe
  assert.equal(await page.locator('.slider-counter').textContent(), '2 / 3');
  await swipe(100, 300);
  assert.equal(await page.locator('.slider-counter').textContent(), '1 / 3');
  await page.context().close();
});

test('homepage: a single-image project has no counter or arrows', { skip }, async () => {
  await seedProject({ title: 'Tek görsel', images: [threeImages[0]] });
  const page = await newPage();
  await page.goto(`${srv.base}/`);
  await page.locator('.project-card').waitFor();

  assert.equal(await page.locator('.slider-counter').count(), 0);
  assert.equal(await page.locator('.slider-button').count(), 0);
  await page.context().close();
});

test('homepage: a failed project load offers a retry', { skip }, async () => {
  await seedProject({ title: 'Sonradan gelen' });
  const page = await newPage();
  let calls = 0;
  await page.route(/\/api\/projects$/, (route) => {
    calls += 1;
    return calls === 1 ? route.fulfill({ status: 500, body: '' }) : route.continue();
  });
  await page.goto(`${srv.base}/`);

  await page.getByRole('button', { name: 'Tekrar dene' }).click();
  await page.locator('.project-card h3').getByText('Sonradan gelen').waitFor({ timeout: 5000 });
  await page.context().close();
});

test('edit page: logging out with unsaved changes asks first and keeps the session if cancelled', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await openEditPage(page);
  await page.click('#title');
  await page.keyboard.type(' yeni');

  await page.click('#logoutBtn'); // the test helper answers "cancel" to the question
  await page.waitForTimeout(300);
  assert.equal(page.dialogs.length, 1);
  assert.match(page.url(), /edit\.html/);
  const status = await page.evaluate(() => fetch('/admin/check-auth').then((r) => r.status));
  assert.equal(status, 200);
  await page.context().close();
});

test('edit page without an id hides the form', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/edit.html`);
  await page.locator('#errorModal').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');

  assert.equal(await page.locator('#projectForm').isVisible(), false);
  await page.context().close();
});

test('admin: logging out still leaves the page when the server cannot be reached', { skip }, async () => {
  const page = await newPage({ loggedIn: true });
  await page.goto(`${srv.base}/admin/`);
  await page.locator('#logoutBtn').waitFor();
  await page.route(/\/admin\/logout$/, (route) => route.abort());
  await page.click('#logoutBtn');
  await page.waitForURL(/login\.html$/);
  await page.context().close();
});

test('homepage on a phone: project images are actually visible', { skip }, async () => {
  await seedProject({ title: 'Telefonda görsel', images: threeImages });
  const page = await newPage({ viewport: { width: 375, height: 740 }, hasTouch: true });
  await page.goto(`${srv.base}/`);
  await page.locator('.slider-image.active').waitFor({ state: 'attached' });

  const height = await page.$eval('.slider-container', (c) => c.getBoundingClientRect().height);
  assert.ok(height >= 250, `image area is ${height}px tall`);
  await page.context().close();
});

test('homepage on a phone: the floating buttons never cover the slider arrows', { skip }, async () => {
  await seedProject({ title: 'Oklar', images: threeImages });
  const page = await newPage({ viewport: { width: 375, height: 740 }, hasTouch: true });
  await page.goto(`${srv.base}/`);
  await page.locator('.slider-button.next').waitFor();

  // The floating buttons are fixed, so compare horizontal ranges: if they do
  // not overlap, no scroll position can put one over an arrow.
  const xRange = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; });
  const overlaps = ([a1, a2], [b1, b2]) => a1 < b2 && b1 < a2;
  for (const arrow of ['.slider-button.prev', '.slider-button.next']) {
    for (const floating of ['.whatsapp-bubble', '.back-to-top']) {
      assert.equal(overlaps(await xRange(arrow), await xRange(floating)), false, `${arrow} / ${floating}`);
    }
    const box = await page.locator(arrow).boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `${arrow} is ${box.width}x${box.height}`);
  }
  await page.context().close();
});

for (const [device, viewport] of [['phone', { width: 375, height: 667 }], ['desktop', { width: 1280, height: 800 }]]) {
  test(`homepage on a ${device}: the first screen says what is offered and how to ask for a quote`, { skip }, async () => {
    const page = await newPage({ viewport });
    await page.goto(`${srv.base}/`);

    assert.equal((await page.locator('.navbar .logo').textContent()).trim(), 'Erdal Kazan · Makina Boya');
    assert.equal(await page.locator('h1').count(), 1, 'one main heading');
    assert.equal((await page.locator('h1').textContent()).trim(), 'Sanayi makine ve ekipman boyası');

    const cta = page.getByRole('link', { name: /WhatsApp'tan teklif al/ });
    assert.equal(await cta.getAttribute('href'), 'https://wa.me/905372568244');
    const box = await cta.boundingBox();
    assert.ok(box.y + box.height <= viewport.height, 'quote button is visible without scrolling');
    const nav = await page.locator('.navbar').boundingBox();
    const heading = await page.locator('h1').boundingBox();
    assert.ok(heading.y >= nav.y + nav.height, 'heading is not hidden under the menu');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width, 'no sideways scrolling');
    await page.context().close();
  });
}

for (const path of ['/admin/', '/admin/new.html', '/admin/edit.html?id=PROJECT']) {
  test(`admin on a small phone: the header of ${path.split('?')[0]} is one slim row`, { skip }, async () => {
    const p = await seedProject({ title: 'Başlık' });
    const page = await newPage({ loggedIn: true, viewport: { width: 360, height: 740 }, hasTouch: true });
    await page.goto(srv.base + path.replace('PROJECT', p._id));
    await page.locator('#logoutBtn').waitFor();

    const header = await page.locator('.admin-header').boundingBox();
    assert.ok(header.height <= 64, `header is ${header.height}px tall`);
    for (const link of await page.locator('.admin-header nav a, .admin-header nav button').all()) {
      const box = await link.boundingBox();
      assert.ok(box.height >= 44, `${await link.textContent()} is ${box.height}px tall`);
      assert.ok(box.x + box.width <= 360, 'link fits on screen');
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360, 'no sideways scrolling');
    await page.context().close();
  });
}
