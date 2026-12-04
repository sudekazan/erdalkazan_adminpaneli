// Form verisini (görseller dahil) sunucuya gönderir ve yükleme ilerlemesini
// bildirir. fetch yükleme ilerlemesi vermediği için XMLHttpRequest kullanılır.
// Yanıt: { ok, status, data } — yanıt JSON değilse data = {}.
// Bağlantı koparsa anlaşılır bir mesajla hata fırlatır.
window.sendForm = function sendForm(url, method, body, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url);
        xhr.withCredentials = true;

        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && onProgress) {
                onProgress(Math.round((event.loaded / event.total) * 100));
            }
        };

        xhr.onload = () => {
            let data = {};
            try {
                const parsed = JSON.parse(xhr.responseText);
                if (parsed && typeof parsed === 'object') data = parsed;
            } catch {
                // JSON olmayan yanıt: data boş kalır
            }
            resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data });
        };

        const failed = () => reject(new Error('Bağlantı kesildi. İnternetinizi kontrol edip tekrar deneyin.'));
        xhr.onerror = failed;
        xhr.onabort = failed;
        xhr.ontimeout = failed;

        xhr.send(body);
    });
};

// Kaydedilmemiş değişiklik varken sayfadan ayrılmadan önce tarayıcının
// "Sayfadan ayrılmak istiyor musunuz?" uyarısını gösterir.
window.UnsavedChanges = (function () {
    let dirty = false;

    window.addEventListener('beforeunload', (event) => {
        if (!dirty) return;
        event.preventDefault();
        event.returnValue = ''; // eski tarayıcılar için
    });

    return {
        track(form) {
            form.addEventListener('input', () => { dirty = true; });
            form.addEventListener('change', () => { dirty = true; });
        },
        markDirty() { dirty = true; },
        clear() { dirty = false; },
        get dirty() { return dirty; },
    };
})();

// Kaydet düğmesindeki yükleniyor durumu ve ilerleme çubuğu.
window.SaveButton = function SaveButton(button) {
    const text = button.querySelector('.save-text');
    const busy = button.querySelector('.save-busy');
    const progress = button.querySelector('progress');
    const percent = button.querySelector('.save-percent');

    return {
        start() {
            button.disabled = true;
            text.hidden = true;
            busy.hidden = false;
            progress.value = 0;
            progress.hidden = false;
            percent.textContent = '%0';
        },
        progress(value) {
            progress.value = value;
            percent.textContent = `%${value}`;
        },
        stop() {
            button.disabled = false;
            text.hidden = false;
            busy.hidden = true;
            progress.hidden = true;
            percent.textContent = '';
        },
    };
};
