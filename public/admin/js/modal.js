// Onay pencereleri (modal) için ortak davranış: açılınca odak ilk düğmeye
// gider, Escape ya da dışarıya tıklama pencereyi kapatır, kapanınca odak
// pencereyi açan düğmeye döner. canClose false dönerken (ör. silme sürerken)
// pencere kapanmaz.
window.Modal = (function () {
    function create(modal, { initialFocus, onClose, canClose } = {}) {
        let opener = null;

        const api = {
            get isOpen() {
                return modal.style.display === 'flex';
            },

            open(trigger) {
                opener = trigger || document.activeElement;
                modal.style.display = 'flex';
                const target = initialFocus || modal.querySelector('button, a[href]');
                if (target) target.focus();
            },

            close() {
                if (!api.isOpen || (canClose && !canClose())) return;
                modal.style.display = 'none';
                if (onClose) onClose();
                if (opener && document.contains(opener)) opener.focus();
                opener = null;
            },
        };

        modal.addEventListener('click', (event) => {
            if (event.target === modal) api.close();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && api.isOpen) api.close();
        });

        return api;
    }

    return { create };
})();
