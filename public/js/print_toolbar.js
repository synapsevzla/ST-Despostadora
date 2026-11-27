/**
 * Script de barra de herramientas de impresión para formatos Carta
 * Soluciones Totales Despostadora - Cumplimiento estricto de Content-Security-Policy (CSP)
 */
document.addEventListener('DOMContentLoaded', () => {
    const btnPrint = document.getElementById('btnPrintDocument');
    const btnClose = document.getElementById('btnCloseWindow');
    const hasElectronPrint = Boolean(window.electronAPI && typeof window.electronAPI.printDocument === 'function');
    const hasElectronClose = Boolean(window.electronAPI && typeof window.electronAPI.closePrintWindow === 'function');

    let isPrinting = false;
    let autoprintTriggered = false;

    async function triggerPrint() {
        if (isPrinting) return;
        isPrinting = true;

        if (btnPrint) {
            btnPrint.disabled = true;
            btnPrint.setAttribute('aria-busy', 'true');
        }

        try {
            if (hasElectronPrint) {
                await window.electronAPI.printDocument();
            } else {
                window.print();
            }
        } finally {
            isPrinting = false;
            if (btnPrint) {
                btnPrint.disabled = false;
                btnPrint.removeAttribute('aria-busy');
            }
        }
    }

    function triggerClose() {
        if (hasElectronClose) {
            window.electronAPI.closePrintWindow();
            return;
        }

        if ((window.opener && !window.opener.closed) || window.history.length <= 1) {
            window.close();
        } else {
            window.history.back();
        }
    }

    if (btnPrint) {
        btnPrint.addEventListener('click', (e) => {
            e.preventDefault();
            triggerPrint();
        });
    }

    if (btnClose) {
        btnClose.addEventListener('click', (e) => {
            e.preventDefault();
            triggerClose();
        });
    }

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'p') {
            e.preventDefault();
            triggerPrint();
            return;
        }
        if (e.key === 'Escape' && !isPrinting) {
            e.preventDefault();
            triggerClose();
        }
    });

    // Disparar autoprint una sola vez si viene ?autoprint=1 en la URL
    try {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('autoprint') === '1') {
            urlParams.delete('autoprint');
            const query = urlParams.toString();
            const cleanUrl = window.location.pathname + (query ? '?' + query : '') + (window.location.hash || '');
            if (window.history && typeof window.history.replaceState === 'function') {
                window.history.replaceState(null, '', cleanUrl);
            }

            const scheduleAutoprint = () => {
                if (autoprintTriggered) return;
                autoprintTriggered = true;
                setTimeout(() => {
                    triggerPrint();
                }, 250);
            };

            if (document.readyState === 'complete') {
                scheduleAutoprint();
            } else {
                window.addEventListener('load', scheduleAutoprint, { once: true });
            }
        }
    } catch (_) {
        // Ignorar si el navegador no soporta URLSearchParams
    }
});
