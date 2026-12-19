# İnceleme Düzeltmeleri — Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Amaç:** 4 Aralık 2026 incelemesinde bulunan arka plan, UI/UX ve güvenlik eksiklerini öncelik sırasıyla kapatmak. Sunucuda/hesaplarda yapılması gerekenler en sonda, kullanıcıya bırakılır.

**Mimari:** Mevcut yapı korunur: Express 5 (`app.js`, `routes/`), sayfa içi script'li düz HTML (`public/admin/*.html`, `makine boya web/index.html`), paylaşılan tarayıcı kodu `public/admin/js/` altında. Yeni bağımlılık eklenmez.

**Teknoloji:** Node ≥ 20, Express 5, jsonwebtoken, Mongoose 8, `node:test`, Playwright (yalnızca testlerde).

**Kaynak (spec):** Bu dosyadaki "Kaynak bulgular" bölümü (sohbetteki incelemenin özeti).

## Kaynak bulgular

| # | Bulgu | Yer |
|---|-------|-----|
| B1 | Yayın kaydı: ters proxy "yok", 3000 portu dışarı açık değil, `TRUST_PROXY` tanımsız; betik Cloudflare Tunnel gibi katmanları tanımıyor | `.github/scripts/sunucu-durum.sh` |
| B2 | Görsel silme butonu yalnızca fareyle üzerine gelince görünüyor (dokunmatik ve klavyede görünmez) | `public/admin/css/admin.css:386-406` |
| B3 | Proje silmede çift tıklama iki istek gönderiyor; modalda Escape yok, `role="dialog"` yok; hatalar `alert()` ile | `public/admin/index.html` |
| B4 | Kaydetmede yükleme ilerlemesi yok; kaydedilmemiş değişiklik uyarısı yok | `public/admin/new.html`, `public/admin/edit.html` |
| B5 | Giriş: yükleniyor durumu, `autocomplete`, `autofocus` yok | `public/admin/login.html` |
| B6 | Görsel silme hatasında sunucu mesajı yerine genel mesaj; eksik id'de `alert()` | `public/admin/edit.html` |
| B7 | Slider'da kaydırma (swipe), sayaç, klavye yok; "Projeler yüklenemedi"de tekrar dene yok; `prefers-reduced-motion` yok | `makine boya web/index.html`, `style.css` |
| B8 | Çıkışta oturum anahtarı 24 saat geçerli kalıyor | `routes/admin.js`, `middleware/auth.js` |
| B9 | HSTS yok; Font Awesome CDN'den SRI'siz | `app.js`, tüm HTML'ler |
| B10 | Kullanılmayan `render.yaml`; Actions eklentileri Node 20 uyarısı | `render.yaml`, `.github/workflows/sunucuya-yayinla.yml` |

## Genel kurallar

- Tüm kullanıcıya görünen metinler Türkçe; buton metinleri fiille başlar ("Sil", "Kaydet", "Tekrar dene"), "Tamam/OK" yok.
- Yeni npm bağımlılığı yok. Testler mevcut `test/helpers/setup.js` (`startServer`, `login`, `seedProject`, `reset`) ve `test/ui.test.js` içindeki `newPage()` kalıbını kullanır.
- Yükleme kuralları değişmez: JPG/PNG/WEBP, görsel başına 10 MB, tek seferde 10 görsel.
- Her görevden sonra `npm test` tamamen yeşil olmalı; her görev ayrı commit.

## Dikkat edilecek durumlar (Review Focus)

1. **Ağ kesilirse yükleme yarıda kalır:** ilerleme çubuğu kaybolmalı, "Kaydet" tekrar tıklanabilir olmalı, hata mesajı görünmeli. Test: Görev 4.
2. **Başarılı kayıttan sonra "kaydedilmemiş değişiklik" uyarısı çıkmamalı** (yönlendirme sırasında). Test: Görev 4.
3. **Tek görselli projede** slider sayacı, oklar ve kaydırma olmamalı. Test: Görev 7.
4. **Süresi dolmuş/geçersiz oturumla çıkış** yine 200 dönmeli, hata vermemeli. Test: Görev 8.
5. **Silme sırasında hata dönerse** "Sil" butonu tekrar etkinleşmeli ve modal açık kalıp mesajı göstermeli. Test: Görev 3.

---

## Öncelik 1 — Bozuk/kilitleyen durumlar

### Görev 1: Yayın kontrolü siteye dışarıdan nasıl erişildiğini anlatsın (B1)

**Dosyalar:**
- Değiştir: `.github/scripts/sunucu-durum.sh`

- [ ] **Adım 1:** Ters proxy tespitine `cloudflared` ekle: `docker ps --format '{{.Image}}'` desenine `cloudflared` ve `systemctl` listesine `cloudflared` eklenir; bulunursa `proxy="var (tünel)"` yazılır.
- [ ] **Adım 2:** Proxy "yok" **ve** port "dışarıya açılmamış" ise şu uyarıyı bas (değer/adres yazdırmadan):
  `::warning::Siteye dışarıdan ulaşan bir yol bulunamadı (ters proxy yok, 3000 portu kapalı). Site internetten açılmıyor olabilir.`
- [ ] **Adım 3:** Mevcut `TRUST_PROXY` uyarısının koşulunu `"$proxy" != "yok"` olarak değiştir (tünel durumunu da kapsasın).
- [ ] **Adım 4:** Doğrula: `bash -n .github/scripts/sunucu-durum.sh` hata vermez; `shellcheck` varsa uyarı yok.
- [ ] **Adım 5:** Commit: `Yayın kontrolü: tünel ve erişilemeyen site durumunu bildir`

### Görev 2: Görsel silme butonu dokunmatikte ve klavyede görünsün (B2)

**Dosyalar:**
- Değiştir: `public/admin/css/admin.css:386-406`
- Test: `test/ui.test.js`

- [ ] **Adım 1: Başarısız test yaz** — `edit page on a phone: the delete button of an existing image is visible`
  ```js
  // viewport { width: 375, height: 800 }, hasTouch: true ile edit.html açılır, 1 görselli proje
  const opacity = await page.locator('.remove-image').first()
    .evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(opacity, '1');
  ```
  `newPage()`'e `hasTouch` seçeneği eklenir (context'e geçirilir).
- [ ] **Adım 2:** `npm test` → bu test FAIL (`'0' !== '1'`).
- [ ] **Adım 3:** CSS: `.remove-image` varsayılan `opacity: 1`; yalnızca `@media (hover: hover) and (pointer: fine)` içinde `opacity: 0`, `.image-preview:hover .remove-image` ve `.image-preview:focus-within .remove-image` ile `1`. Buton dokunma alanı en az 40×40 px.
- [ ] **Adım 4:** `npm test` → PASS.
- [ ] **Adım 5:** Commit: `Görsel silme butonu telefonda ve klavyede görünür`

### Görev 3: Proje silme güvenilir olsun; modal klavyeyle kapansın (B3)

**Dosyalar:**
- Değiştir: `public/admin/index.html`
- Test: `test/ui.test.js`

- [ ] **Adım 1: Başarısız testler yaz**
  - `admin list: clicking delete twice sends one request` — `page.on('request')` ile `DELETE /api/projects/:id` sayılır; `#confirmDelete`'e `dblclick()` → sayı `1`, `page.dialogs` boş.
  - `admin list: the delete dialog closes with Escape and has a dialog role` — modal açılır, `Escape` basılır → `#deleteModal` görünmez; `#deleteModal .modal-content` üzerinde `role="dialog"` ve `aria-modal="true"`.
  - `admin list: a failed delete shows the server message and re-enables the button` — `page.route` ile DELETE'e `500 {"message":"Proje silinemedi"}` döndür → modal içindeki `#deleteError` metni `Proje silinemedi`, `#confirmDelete` etkin, `page.dialogs` boş.
- [ ] **Adım 2:** `npm test` → üçü FAIL.
- [ ] **Adım 3:** Uygula: onaylamada `confirmDelete.disabled = true` ve metin "Siliniyor..."; bitince geri al. Modal içine `<p id="deleteError" class="error-message" role="alert">` ekle; hatalar buraya yazılır, `alert()` kalmaz. `.modal-content`'e `role="dialog" aria-modal="true" aria-labelledby`. Escape ile kapanma; açılınca odak "İptal"e, kapanınca tetikleyen "Sil" butonuna döner. Çıkış bağlantısı `<button type="button">` olur (görünüm aynı kalır).
- [ ] **Adım 4:** `npm test` → PASS.
- [ ] **Adım 5:** Commit: `Proje silme: çift tıklamaya karşı kilit, Escape, sayfa içi hata`

## Öncelik 2 — Kullanım kolaylığı

### Görev 4: Yükleme ilerlemesi ve kaydedilmemiş değişiklik uyarısı (B4)

**Dosyalar:**
- Oluştur: `public/admin/js/send-form.js`
- Değiştir: `public/admin/new.html`, `public/admin/edit.html`, `public/admin/css/admin.css`
- Test: `test/ui.test.js`

**Arayüz:**
- Üretir: `window.sendForm(url: string, method: 'POST'|'PUT', body: FormData, onProgress: (percent: number) => void): Promise<{ ok: boolean, status: number, data: object }>` — `XMLHttpRequest` + `upload.onprogress` ile (fetch yükleme ilerlemesi vermez). Ağ hatasında `Error('Bağlantı kesildi. İnternetinizi kontrol edip tekrar deneyin.')` ile reddeder. Yanıt JSON değilse `data = {}`.

- [ ] **Adım 1: Başarısız testler yaz**
  - `new project page shows upload progress while saving` — `page.route('/api/projects')` yanıtı 500 ms geciktirilir; submit sonrası `progress#uploadProgress` görünür.
  - `new project page: a dropped connection re-enables saving and explains why` — `route.abort()` → `#errorMessage` içinde `Bağlantı kesildi`, submit butonu etkin, ilerleme gizli.
  - `edit page warns before leaving with unsaved changes` — başlık değiştirilir, `page.goto('/admin')` → `beforeunload` dialog'u yakalanır (`page.on('dialog')` tipi `beforeunload`).
  - `edit page does not warn after a successful save` — başlık değiştir, kaydet → `/admin`'e dialog olmadan gidilir.
- [ ] **Adım 2:** `npm test` → dördü FAIL.
- [ ] **Adım 3:** `send-form.js`'i yaz; iki sayfada `fetch` yerine kullan. Butonun içine `<progress id="uploadProgress" max="100" hidden>` ve yüzde metni. Form `input`/`change` ve picker değişince `dirty = true`; `beforeunload` yalnızca `dirty` iken `preventDefault()`; başarılı kayıtta yönlendirmeden önce `dirty = false`.
- [ ] **Adım 4:** `npm test` → PASS.
- [ ] **Adım 5:** Commit: `Kaydetme: yükleme ilerlemesi, bağlantı hatası, kaydedilmemiş değişiklik uyarısı`

### Görev 5: Giriş sayfası (B5)

**Dosyalar:** Değiştir `public/admin/login.html` · Test `test/ui.test.js`

- [ ] **Adım 1: Başarısız test** — `login page: the button shows progress and the field is ready to type`: `#password` odakta (`document.activeElement.id === 'password'`), `autocomplete="current-password"`; giriş isteği 500 ms geciktirilirken buton `disabled` ve metni `Giriş yapılıyor...`. Hata mesajı alanında `role="alert"`.
- [ ] **Adım 2:** FAIL gör.
- [ ] **Adım 3:** Uygula (gizli `username` alanı eklenmez; tek şifre).
- [ ] **Adım 4:** PASS gör (mevcut hizalama testi de geçmeli).
- [ ] **Adım 5:** Commit: `Giriş sayfası: yükleniyor durumu, otomatik odak, şifre hatırlama`

### Görev 6: Düzenleme sayfası hata mesajları (B6)

**Dosyalar:** Değiştir `public/admin/edit.html` · Test `test/ui.test.js`

- [ ] **Adım 1: Başarısız testler**
  - `edit page shows the server's reason when an image cannot be deleted` — DELETE görsel `404 {"message":"Görsel bulunamadı"}` → `#errorMessage` = `Görsel bulunamadı`.
  - `edit page without an id explains the problem instead of an alert` — `/admin/edit.html` (id yok) → `page.dialogs` boş, `#errorMessage` `Proje seçilmedi` içerir, modalda "Projelere dön" bağlantısı.
- [ ] **Adım 2:** FAIL gör.
- [ ] **Adım 3:** Catch'te `error.message` kullan; `alert` yerine `showError` + "Projelere dön" bağlantısı. Hata modalındaki "Tamam" → "Kapat". Görsel silme modalı Görev 3'teki gibi `role="dialog"` ve odak yönetimi alır.
- [ ] **Adım 4:** PASS gör.
- [ ] **Adım 5:** Commit: `Düzenleme sayfası: anlaşılır hata mesajları`

### Görev 7: Ana site slider ve hata durumu (B7)

**Dosyalar:** Değiştir `makine boya web/index.html`, `makine boya web/style.css` · Test `test/ui.test.js`

- [ ] **Adım 1: Başarısız testler**
  - `homepage slider shows a counter and moves with arrow keys` — 3 görselli proje; `.slider-counter` = `1 / 3`; slider'a odaklan, `ArrowRight` → `2 / 3`, aktif görsel 2. sıradaki.
  - `homepage slider moves with a swipe on a phone` — 375 px, `hasTouch`; `touchstart` x=300 → `touchend` x=100 dispatch → `2 / 3`.
  - `homepage: a single-image project has no counter or arrows` — `.slider-counter` ve `.slider-button` sayısı 0.
  - `homepage: a failed project load offers a retry` — ilk `/api/projects` 500, sonra 200 → "Tekrar dene" butonu, tıklanınca proje kartı görünür.
- [ ] **Adım 2:** FAIL gör.
- [ ] **Adım 3:** Slider container'ına `tabindex="0"`, `role="region"`, `aria-roledescription="slider"`, `aria-label="<başlık> görselleri"`; sayaç `aria-live="polite"`. Kaydırma eşiği 40 px yatay. Hata durumu ayrı bir `renderLoadError()` ile buton üretir. `style.css`: `@media (prefers-reduced-motion: reduce)` içinde `html { scroll-behavior: auto }` ve geçişler `none`; başa dön butonunda `behavior` bu tercihe göre `'auto'`.
- [ ] **Adım 4:** PASS gör.
- [ ] **Adım 5:** Commit: `Ana site: slider sayaç, kaydırma ve klavye; tekrar dene; hareketi azalt`

## Öncelik 3 — Güvenlik sıkılaştırma ve bakım

### Görev 8: Çıkış yapınca oturum geçersiz olsun (B8)

**Dosyalar:**
- Değiştir: `middleware/auth.js`, `routes/admin.js`
- Test: `test/auth.test.js`

**Arayüz:**
- Üretir: `revokeSession(payload: { jti: string, exp: number }): void` (`middleware/auth.js`) — `jti`'yi `exp` zamanına kadar bellekteki bir `Map`'te tutar; süresi geçenler eklemede temizlenir. `verifySession` iptal edilmiş `jti` için `null` döner.
- Token imzalanırken `jwtid: crypto.randomUUID()` eklenir.

- [ ] **Adım 1: Başarısız testler**
  - `a session stops working after logout` — `login()` → çerezle `POST /admin/logout` → aynı çerezle `GET /admin/check-auth` → `401`.
  - `logout with an invalid or missing session still succeeds` — geçersiz çerezle ve çerezsiz `POST /admin/logout` → `200`.
- [ ] **Adım 2:** FAIL gör (ilki 200 döner).
- [ ] **Adım 3:** Uygula. Not: liste bellek içi; kapsayıcı yeniden başlarsa sıfırlanır (tek süreçli uygulama için kabul edilen sınır, kod yorumunda belirtilir).
- [ ] **Adım 4:** PASS gör.
- [ ] **Adım 5:** Commit: `Çıkışta oturumu geçersiz kıl`

### Görev 9: HSTS ve Font Awesome bütünlük kontrolü (B9)

**Dosyalar:** Değiştir `app.js`, `public/admin/index.html`, `new.html`, `edit.html`, `makine boya web/index.html` · Test `test/pages.test.js`

- [ ] **Adım 1: Başarısız testler**
  - `production responses ask browsers to stay on HTTPS` — `NODE_ENV=production` iken yanıtta `Strict-Transport-Security: max-age=15552000`; `development` iken başlık yok. (`includeSubDomains` yok: alt alan adları bilinmiyor.)
  - `every external stylesheet is pinned with an integrity hash` — tüm HTML'lerde `https://` ile başlayan her `<link rel="stylesheet">` `integrity="sha512-..."` ve `crossorigin="anonymous"` taşır.
- [ ] **Adım 2:** FAIL gör.
- [ ] **Adım 3:** Başlığı istek anında `process.env.NODE_ENV`'e bakarak ekle. SRI değeri: `curl -s https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css | openssl dgst -sha512 -binary | openssl base64 -A` (ağ kapalıysa cdnjs API'deki `sri` alanı). Dört sayfada aynı değer.
- [ ] **Adım 4:** PASS gör; tarayıcı testlerinde ikonların yüklendiği bozulmamalı.
- [ ] **Adım 5:** Commit: `HSTS ve Font Awesome SRI`

### Görev 10: Bakım — eski Render ayarı ve Actions sürümleri (B10)

**Dosyalar:** Sil `render.yaml` · Değiştir `.github/workflows/sunucuya-yayinla.yml`, `README.md`

- [ ] **Adım 1:** `render.yaml`'ı sil; README'de Render'a değinen yer varsa kaldır.
- [ ] **Adım 2:** `actions/checkout`, `actions/setup-node`, `docker/login-action`, `docker/build-push-action` için Node 24 kullanan en güncel ana sürümleri `gh api repos/<owner>/<repo>/releases/latest` ile doğrula ve güncelle.
- [ ] **Adım 3:** Doğrula: PR'daki `test` işi yeşil ve kayıtta "Node.js 20 is deprecated" uyarısı yok.
- [ ] **Adım 4:** Commit: `Bakım: kullanılmayan Render ayarı ve Actions sürümleri`

---

## Sizin yapmanız gerekenler (en son, adım adım anlatılacak)

Bunlar sunucuya ve hesaplara erişim gerektirdiği için kodla çözülemiyor. Kod görevleri bitince her birini nasıl yapacağınızı ayrıca anlatacağım.

- [ ] **K1 – Sitenin internete nasıl açıldığını netleştirmek ve `TRUST_PROXY` ayarı** (en önemlisi). Görev 1'den sonraki yayın kaydı ipucu verecek. Önde Cloudflare Tunnel ya da benzeri bir katman varsa sunucudaki ayarlara `TRUST_PROXY=1` eklenecek. Yoksa site dışarıdan açılmıyor olabilir.
- [ ] **K2 – Sitenin HTTPS ile açıldığını doğrulamak.** HSTS (Görev 9) ve güvenli çerez buna bağlı.
- [ ] **K3 – `ADMIN_PASSWORD`'ün bcrypt hash olduğunu kontrol etmek.** Düz metinse hash'e çevrilecek.
- [ ] **K4 – Render hesabında eski bir servis açık kaldıysa kapatmak.**
- [ ] **K5 – Değişiklikleri birleştirmek (PR merge) ve yayından sonra telefonda kontrol etmek:** görsel silme, proje silme, slider.
