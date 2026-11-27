/**
 * Proceso Principal de Electron (main.js)
 * Maneja el ciclo de vida, detección de .env, servidor PHP embebido y ventanas.
 */
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const configManager = require('./configManager');
const phpManager = require('./phpManager');
const { getAvailablePort } = require('./portFinder');

let mainWindow = null;
let setupWindow = null;
let appPort = null;
const printingContents = new Set();
let lastRestoreFocusAt = 0;

// Garantizar una única instancia de la aplicación
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
        } else if (setupWindow) {
            if (setupWindow.isMinimized()) setupWindow.restore();
            setupWindow.focus();
        }
    });
}

function createSetupWindow() {
    if (setupWindow) return;

    setupWindow = new BrowserWindow({
        width: 640,
        height: 640,
        resizable: false,
        maximizable: false,
        frame: false,
        backgroundColor: '#141720',
        center: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    setupWindow.loadFile(path.join(__dirname, 'wizard', 'setup.html'));

    setupWindow.on('closed', () => {
        setupWindow = null;
        // Si se cierra el asistente sin haber configurado y no hay mainWindow, salir
        if (!mainWindow) {
            app.quit();
        }
    });
}

async function createMainWindow(port) {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 1024,
        minHeight: 680,
        frame: false,
        backgroundColor: '#141720',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    const allowedOrigin = `http://127.0.0.1:${port}`;
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        let isAllowed = url === 'about:blank';
        if (!isAllowed) {
            try {
                isAllowed = new URL(url).origin === allowedOrigin;
            } catch (_) {
                isAllowed = false;
            }
        }
        if (!isAllowed) {
            return { action: 'deny' };
        }
        return {
            action: 'allow',
            overrideBrowserWindowOptions: {
                width: 960,
                height: 820,
                minWidth: 720,
                minHeight: 600,
                frame: true,
                autoHideMenuBar: true,
                backgroundColor: '#e5e5e5',
                center: true,
                webPreferences: {
                    preload: path.join(__dirname, 'preload.js'),
                    contextIsolation: true,
                    nodeIntegration: false
                }
            }
        };
    });

    mainWindow.webContents.on('did-create-window', (childWindow) => {
        childWindow.setMenu(null);
        childWindow.setMenuBarVisibility(false);
        childWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    });

    const targetUrl = `http://127.0.0.1:${port}/login`;
    console.log(`[MAIN] Cargando aplicación web en: ${targetUrl}`);
    mainWindow.loadURL(targetUrl);

    // Restauración y garantía de foco de teclado en ventana principal sin robar foco a impresión/hijas
    mainWindow.webContents.on('did-finish-load', () => {
        if (mainWindow && !mainWindow.isDestroyed() && printingContents.size === 0 && BrowserWindow.getAllWindows().length === 1) {
            mainWindow.focus();
            mainWindow.webContents.focus();
        }
    });

    mainWindow.on('focus', () => {
        if (mainWindow && !mainWindow.isDestroyed() && printingContents.size === 0 && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
            mainWindow.webContents.focus();
        }
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
        for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) win.close();
        }
    });
}

async function startMainApp() {
    try {
        appPort = await getAvailablePort(8088);
        console.log(`[MAIN] Puerto TCP libre asignado: ${appPort}`);

        const envConfig = configManager.getConfig();
        const envPath = configManager.findEnvPath();
        phpManager.start(appPort, { ...envConfig, ENV_PATH: envPath || '' });

        const isReady = await phpManager.waitForReady();
        if (!isReady) {
            console.warn('[MAIN] Servidor PHP tardó en responder, intentando abrir ventana...');
        }

        await createMainWindow(appPort);
    } catch (err) {
        console.error('[MAIN ERROR] Error al iniciar la aplicación:', err);
        dialog.showErrorBox(
            'Error al Iniciar ST Despostadora',
            `No se pudo iniciar el servidor interno:\n${err.message}`
        );
        app.quit();
    }
}

// Inicialización de la aplicación
app.whenReady().then(async () => {
    // 1. Manejadores IPC de Controles de Ventana
    ipcMain.on('window-minimize', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) win.minimize();
    });

    ipcMain.on('window-maximize', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) {
            if (win.isMaximized()) {
                win.unmaximize();
            } else {
                win.maximize();
            }
        }
    });

    ipcMain.on('window-close', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) win.close();
    });

    // Manejador IPC para restaurar foco de teclado en ventana principal sin marco (sin blur/focus loop)
    ipcMain.on('restore-focus', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || win.isDestroyed() || win !== mainWindow) return;
        if (printingContents.size > 0 || BrowserWindow.getAllWindows().length > 1) return;

        const now = Date.now();
        if (now - lastRestoreFocusAt < 800) return;
        lastRestoreFocusAt = now;

        if (!win.isFocused()) {
            win.focus();
        }
        if (win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.focus();
        }
    });

    // Impresión nativa segura por IPC para evitar bucles de diálogo y foco en Windows
    ipcMain.handle('print-document', (event) => {
        const wc = event.sender;
        if (!wc || wc.isDestroyed()) {
            return { success: false, error: 'Ventana no disponible' };
        }
        if (printingContents.has(wc.id)) {
            return { success: false, busy: true };
        }

        const win = BrowserWindow.fromWebContents(wc);
        if (win && !win.isDestroyed()) {
            if (win.isMinimized()) win.restore();
            win.focus();
        }

        const wcId = wc.id;
        printingContents.add(wcId);

        return new Promise((resolve) => {
            let settled = false;
            const finish = (result) => {
                if (settled) return;
                settled = true;
                if (!wc.isDestroyed()) {
                    wc.removeListener('destroyed', onDestroyed);
                }
                printingContents.delete(wcId);
                resolve(result);
            };
            const onDestroyed = () => finish({ success: false, error: 'Ventana cerrada' });
            wc.once('destroyed', onDestroyed);

            try {
                wc.print({ silent: false, printBackground: true }, (success, failureReason) => {
                    setTimeout(() => {
                        finish({
                            success: Boolean(success),
                            error: failureReason || ''
                        });
                    }, 150);
                });
            } catch (err) {
                finish({
                    success: false,
                    error: err && err.message ? err.message : 'Error al iniciar impresión'
                });
            }
        });
    });

    // Cierre limpio de la ventana de impresión sin cerrar la aplicación principal
    ipcMain.on('close-print-window', (event) => {
        const wc = event.sender;
        if (wc) {
            printingContents.delete(wc.id);
        }
        const win = BrowserWindow.fromWebContents(wc);
        if (!win || win.isDestroyed()) return;

        if (win !== mainWindow) {
            win.close();
            return;
        }

        if (wc && !wc.isDestroyed()) {
            if (wc.navigationHistory && typeof wc.navigationHistory.canGoBack === 'function') {
                if (wc.navigationHistory.canGoBack()) {
                    wc.navigationHistory.goBack();
                }
            } else if (typeof wc.canGoBack === 'function' && wc.canGoBack()) {
                wc.goBack();
            }
        }
    });

    // 2. Manejadores IPC para Configuración de Base de Datos
    ipcMain.handle('test-db-connection', async (_, data) => {
        return await phpManager.testDbConnection(data);
    });

    ipcMain.handle('save-db-config', async (_, data) => {
        try {
            configManager.saveConfig(data);

            // Iniciar aplicación principal
            if (setupWindow) {
                setupWindow.destroy();
                setupWindow = null;
            }

            await startMainApp();
            return true;
        } catch (err) {
            console.error('[MAIN] Error al guardar config:', err);
            return false;
        }
    });

    // 3. Comprobar si existe configuración válida (.env)
    if (configManager.hasValidConfig()) {
        console.log('[MAIN] Configuración .env válida encontrada. Iniciando aplicación...');
        await startMainApp();
    } else {
        console.log('[MAIN] No se encontró .env válido. Abriendo Asistente de Configuración...');
        createSetupWindow();
    }
});

// Limpieza absoluta de procesos
function cleanup() {
    phpManager.stop();
}

app.on('before-quit', cleanup);
app.on('will-quit', cleanup);
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });

app.on('window-all-closed', () => {
    cleanup();
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
