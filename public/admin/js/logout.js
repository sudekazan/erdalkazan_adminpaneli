// "Çıkış Yap" düğmesi. Kaydedilmemiş değişiklik varsa önce sorar: çıkış
// isteği oturumu sunucuda hemen geçersiz kıldığı için, sayfada kalınacaksa
// istek hiç gönderilmemeli. Sunucuya ulaşılamasa bile giriş sayfasına gider.
document.getElementById('logoutBtn').addEventListener('click', async () => {
    const unsaved = window.UnsavedChanges;
    if (unsaved && unsaved.dirty) {
        if (!window.confirm('Kaydedilmemiş değişiklikleriniz var. Yine de çıkış yapmak istiyor musunuz?')) return;
        unsaved.clear();
    }
    try {
        await fetch('/admin/logout', { method: 'POST', credentials: 'same-origin' });
    } catch (error) {
        console.error('Çıkış isteği gönderilemedi:', error);
    } finally {
        window.location.href = '/admin/login.html';
    }
});
