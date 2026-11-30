/**
 * MetaFold Offline Template QR & DataMatrix Label Modal
 *
 * Uses the already-vendored ZXing library (`src/js/vendor/zxing.min.js`) to render compact
 * `metafold:tpl:<uuid>` QR Codes and DataMatrix labels offline (SVG preview + SVG/PNG export).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.templateQrModal = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const ZPL_STORAGE_PRESET_KEY = 'metafold_zpl_label_preset';
    const ZPL_STORAGE_DPI_KEY = 'metafold_zpl_dpi';
    const ZPL_PRESETS = Object.freeze({
        '51x32': {
            label: '51 × 32 mm (2" × 1.25")',
            widthMm: 50.8,
            heightMm: 31.75,
            widthDots203: 406,
            heightDots203: 254,
            widthDots300: 600,
            heightDots300: 375
        },
        '60x30': {
            label: '60 × 30 mm',
            widthMm: 60,
            heightMm: 30,
            widthDots203: 480,
            heightDots203: 240,
            widthDots300: 720,
            heightDots300: 360
        },
        '60x25': {
            label: '60 × 25 mm',
            widthMm: 60,
            heightMm: 25,
            widthDots203: 480,
            heightDots203: 200,
            widthDots300: 720,
            heightDots300: 300
        },
        '60x40': {
            label: '60 × 40 mm',
            widthMm: 60,
            heightMm: 40,
            widthDots203: 480,
            heightDots203: 320,
            widthDots300: 720,
            heightDots300: 480
        },
        '25x13': {
            label: '25 × 13 mm (Mini)',
            widthMm: 25,
            heightMm: 13,
            widthDots203: 200,
            heightDots203: 104,
            widthDots300: 300,
            heightDots300: 156
        }
    });

    const templateQrModal = {
        _isOpen: false,
        _entityType: 'template', // 'template' | 'project'
        _entityName: '',
        _currentTemplate: null,
        _currentUuid: null,
        _currentUri: '',
        _format: 'qr', // 'qr' | 'datamatrix'
        _includeLabel: true,
        _zplPreset: '51x32',
        _zplDpi: 203,
        _escHandler: null,

        _getZXing() {
            if (typeof window !== 'undefined' && window.ZXing) return window.ZXing;
            if (typeof require === 'function') {
                try {
                    return require('./vendor/zxing.min.js');
                } catch (_) {}
            }
            return null;
        },

        _getUuidHelper() {
            if (typeof window !== 'undefined' && window.metafoldTemplateUuid) {
                return window.metafoldTemplateUuid;
            }
            if (typeof require === 'function') {
                try {
                    return require('./shared/templateUuid.js');
                } catch (_) {}
            }
            return null;
        },

        _escHtml(str) {
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        },

        /**
         * Encode payload string into a ZXing BitMatrix using QRCodeWriter or DataMatrixWriter.
         * @param {string} payload
         * @param {'qr'|'datamatrix'} [format='qr']
         * @returns {Object} ZXing BitMatrix
         */
        encodeMatrix(payload, format = 'qr') {
            const Z = this._getZXing();
            if (!Z) {
                throw new Error('ZXing library is not loaded');
            }

            if (format === 'datamatrix') {
                if (!Z.DataMatrixWriter) throw new Error('DataMatrixWriter unavailable');
                const writer = new Z.DataMatrixWriter();
                return writer.encode(payload, Z.BarcodeFormat.DATA_MATRIX, 0, 0, new Map());
            }

            if (!Z.QRCodeWriter) throw new Error('QRCodeWriter unavailable');
            const writer = new Z.QRCodeWriter();
            const hints = new Map();
            if (Z.EncodeHintType && Z.EncodeHintType.MARGIN !== undefined) {
                hints.set(Z.EncodeHintType.MARGIN, 0);
            }
            return writer.encode(payload, Z.BarcodeFormat.QR_CODE, 0, 0, hints);
        },

        /**
         * Render a ZXing BitMatrix as a crisp SVG string with quiet-zone padding.
         * @param {Object} bitMatrix
         * @param {Object} [options={}]
         * @returns {string} SVG markup
         */
        renderMatrixSvg(bitMatrix, options = {}) {
            const w = bitMatrix.getWidth();
            const h = bitMatrix.getHeight();
            const quiet = Number.isFinite(options.quietZone) ? options.quietZone : 3;
            const totalW = w + quiet * 2;
            const totalH = h + quiet * 2;
            const sizePx = Number(options.sizePx) > 0 ? Number(options.sizePx) : 240;
            const fg = options.darkColor || '#111827';
            const bg = options.lightColor || '#ffffff';
            const ariaLabel = this._escHtml(options.ariaLabel || 'MetaFold Label Code');

            const parts = [];
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (bitMatrix.get(x, y)) {
                        parts.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
                    }
                }
            }

            return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="${ariaLabel}">` +
                `<rect width="${totalW}" height="${totalH}" fill="${bg}"/>` +
                `<path d="${parts.join('')}" fill="${fg}"/>` +
                `</svg>`;
        },

        _getDisplayName() {
            const fallback = this._entityType === 'project' ? 'MetaFold Project' : 'MetaFold Template';
            return this._entityName || this._currentTemplate?.name || fallback;
        },

        _getFilenameSlug() {
            const fallback = this._entityType === 'project' ? 'project' : 'template';
            const cleaned = this._getDisplayName().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
            return cleaned || fallback;
        },

        /**
         * Open the QR / DataMatrix modal for a template (auto-assigns UUID if own template lacks one).
         * @param {Object|null} [template=null]
         */
        async open(template = null) {
            const target = template || (typeof window !== 'undefined' ? window.templateManager?.currentTemplate : null);
            if (!target) {
                if (typeof window !== 'undefined' && window.app?.showError) {
                    window.app.showError('Please select a template first.');
                } else if (typeof alert === 'function') {
                    alert('Please select a template first.');
                }
                return;
            }

            const helper = this._getUuidHelper();
            if (!helper) {
                throw new Error('Template UUID helper missing');
            }

            let uuid = helper.normalizeUuid(target.uuid);
            if (!uuid) {
                if (target.isOwn === false) {
                    const msg = 'This shared template does not have a UUID yet. Please copy it to your own templates or ask the owner to save it once.';
                    if (typeof window !== 'undefined' && window.app?.showError) {
                        window.app.showError(msg);
                    } else if (typeof alert === 'function') {
                        alert(msg);
                    }
                    return;
                }

                uuid = helper.generateTemplateUuid();
                target.uuid = uuid;

                // Persist assigned UUID to the user's own template immediately
                if (typeof window !== 'undefined' && window.templateManager) {
                    const idx = window.templateManager.templates.findIndex(t =>
                        (t.id && t.id === target.id) ||
                        (t.name === target.name && t.createdBy === target.createdBy)
                    );
                    if (idx >= 0 && typeof window.templateManager.update === 'function') {
                        try {
                            await window.templateManager.update(idx, { ...window.templateManager.templates[idx], uuid });
                        } catch (err) {
                            console.warn('⚠️ Could not persist newly assigned template UUID:', err.message);
                        }
                    }
                }
            }

            this._entityType = 'template';
            this._entityName = target.name || 'MetaFold Template';
            this._currentTemplate = target;
            this._currentUuid = uuid;
            this._currentUri = helper.formatTemplateUri(uuid);
            this._restoreZplPreferences();
            this._applyPrinterSettingsDefaults();
            this._isOpen = true;
            this._renderModal();
            this._refreshPreview();
        },

        /**
         * Open the QR / DataMatrix / Zebra ZPL label modal for a MetaFold project (`metafold:proj:<uuid>`).
         * @param {Object} project
         */
        openForProject(project) {
            const helper = this._getUuidHelper();
            if (!helper) {
                throw new Error('Template UUID helper missing');
            }

            const rawId = project?.projectId || project?.metafold_project_id || project?.metadata?.metafold_project_id || '';
            const uuid = helper.normalizeUuid(typeof rawId === 'string' ? rawId : String(rawId || ''));
            if (!uuid) {
                const msg = 'This project does not have a valid MetaFold Project UUID.';
                if (typeof window !== 'undefined' && window.app?.showError) {
                    window.app.showError(msg);
                } else if (typeof alert === 'function') {
                    alert(msg);
                }
                return;
            }

            this._entityType = 'project';
            this._currentTemplate = null;
            this._entityName = project?.name || project?.metadata?.projectName || 'MetaFold Project';
            this._currentUuid = uuid;
            this._currentUri = helper.formatProjectUri(uuid);
            this._restoreZplPreferences();
            this._applyPrinterSettingsDefaults();
            this._isOpen = true;
            if (typeof document !== 'undefined') {
                this._renderModal();
                this._refreshPreview();
            }
        },

        _getDirectPrintConfig() {
            const sm = (typeof window !== 'undefined' && window.settingsManager) ? window.settingsManager : null;
            const read = (key, fallback) => {
                if (sm && sm.settings && Object.prototype.hasOwnProperty.call(sm.settings, key) && sm.settings[key] !== undefined) {
                    return sm.settings[key];
                }
                if (sm && sm.defaultSettings && Object.prototype.hasOwnProperty.call(sm.defaultSettings, key)) {
                    return sm.defaultSettings[key];
                }
                return fallback;
            };

            const enabled = read('printer.enabled', false) === true;
            const connectionType = read('printer.connection_type', 'usb') === 'network' ? 'network' : 'usb';
            const printerName = String(read('printer.printer_name', '') || '').trim();
            const host = String(read('printer.host', '') || '').trim();
            const rawPort = parseInt(read('printer.port', 9100), 10);
            const port = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 9100;
            const defaultFormat = read('printer.default_format', 'datamatrix') === 'qr' ? 'qr' : 'datamatrix';
            const rawPreset = String(read('printer.default_preset', '51x32') || '51x32');
            const defaultPreset = ZPL_PRESETS[rawPreset] ? rawPreset : '51x32';
            const defaultDpi = Number(read('printer.default_dpi', 203)) === 300 ? 300 : 203;
            const includeLabel = read('printer.include_label', true) !== false;

            return {
                enabled,
                connectionType,
                printerName,
                host,
                port,
                defaultFormat,
                defaultPreset,
                defaultDpi,
                includeLabel
            };
        },

        _applyPrinterSettingsDefaults() {
            const cfg = this._getDirectPrintConfig();
            if (!cfg.enabled) return;
            this._format = cfg.defaultFormat;
            this._zplPreset = cfg.defaultPreset;
            this._zplDpi = cfg.defaultDpi;
            this._includeLabel = cfg.includeLabel;
        },

        async printZplDirect(btnEl = null) {
            const statusEl = (typeof document !== 'undefined') ? document.getElementById('mfQrDirectPrintStatus') : null;
            const setStatus = (msg, kind = 'info') => {
                if (!statusEl) return;
                statusEl.textContent = msg;
                statusEl.className = `mf-qr-zpl-status mf-qr-zpl-status-${kind}`;
                statusEl.style.display = 'block';
            };

            const cfg = this._getDirectPrintConfig();
            if (!cfg.enabled) {
                setStatus('Direct printing is disabled. Enable it in Settings → Label Printer.', 'error');
                return { success: false, error: 'Direct printing is disabled.' };
            }

            if (typeof window === 'undefined' || !window.electronAPI || typeof window.electronAPI.printZplLabel !== 'function') {
                setStatus('Direct printing requires the MetaFold desktop app.', 'error');
                return { success: false, error: 'Direct printing API unavailable.' };
            }

            const zpl = this.generateZpl();
            const docName = `MetaFold - ${this._getDisplayName()}`;
            const prevText = btnEl ? btnEl.textContent : '';
            if (btnEl) {
                btnEl.disabled = true;
                btnEl.textContent = '⏳ Printing...';
            }
            setStatus('Sending ZPL label to printer...', 'info');

            try {
                const res = await window.electronAPI.printZplLabel({
                    connectionType: cfg.connectionType,
                    printerName: cfg.printerName,
                    host: cfg.host,
                    port: cfg.port,
                    zpl,
                    documentName: docName
                });

                if (res && res.success) {
                    if (btnEl) btnEl.textContent = '✅ Printed';
                    setStatus(`✅ ${res.message || 'Label sent to printer!'}`, 'success');
                    if (btnEl) {
                        setTimeout(() => {
                            btnEl.textContent = prevText || '🖨️ Print';
                            btnEl.disabled = false;
                        }, 1800);
                    }
                    return res;
                }

                const errMsg = res?.error || 'Direct print failed.';
                if (btnEl) {
                    btnEl.textContent = prevText || '🖨️ Print';
                    btnEl.disabled = false;
                }
                setStatus(`❌ ${errMsg}`, 'error');
                return { success: false, error: errMsg };
            } catch (err) {
                if (btnEl) {
                    btnEl.textContent = prevText || '🖨️ Print';
                    btnEl.disabled = false;
                }
                setStatus(`❌ ${err.message}`, 'error');
                return { success: false, error: err.message };
            }
        },

        _restoreZplPreferences() {
            try {
                if (typeof localStorage !== 'undefined') {
                    const savedPreset = localStorage.getItem(ZPL_STORAGE_PRESET_KEY);
                    if (savedPreset && ZPL_PRESETS[savedPreset]) {
                        this._zplPreset = savedPreset;
                    }
                    const savedDpi = Number(localStorage.getItem(ZPL_STORAGE_DPI_KEY));
                    if (savedDpi === 203 || savedDpi === 300) {
                        this._zplDpi = savedDpi;
                    }
                }
            } catch (_) {}
        },

        setZplPreset(presetKey) {
            if (!ZPL_PRESETS[presetKey]) return;
            this._zplPreset = presetKey;
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(ZPL_STORAGE_PRESET_KEY, presetKey);
                }
            } catch (_) {}
        },

        setZplDpi(dpi) {
            const normalizedDpi = Number(dpi) === 300 ? 300 : 203;
            this._zplDpi = normalizedDpi;
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(ZPL_STORAGE_DPI_KEY, String(normalizedDpi));
                }
            } catch (_) {}
        },

        /**
         * Escape special ZPL field characters for safe use with `^FH\`.
         * Preserves UTF-8 characters (umlauts, accents) for `^CI28`.
         * @param {*} str
         * @returns {string}
         */
        escapeZplFieldData(str) {
            return String(str ?? '')
                .replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ')
                .trim()
                .replace(/\\/g, '\\5C')
                .replace(/\^/g, '\\5E')
                .replace(/~/g, '\\7E');
        },

        _estimateZplTextWidthDots(text, fontH) {
            let units = 0;
            for (const ch of String(text || '')) {
                if ('ilI1|.,:;\'!` '.includes(ch)) {
                    units += 0.30;
                } else if ('MW@#%&'.includes(ch)) {
                    units += 0.78;
                } else if (ch >= 'A' && ch <= 'Z') {
                    units += 0.60;
                } else if (ch === '_' || ch === '-' || ch === '/') {
                    units += 0.52;
                } else {
                    units += 0.50;
                }
            }
            return units * fontH;
        },

        _estimateZplWrappedLines(text, fontH, maxWidthDots) {
            const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
            if (!cleaned) return 1;
            const safeWidth = Math.max(fontH, maxWidthDots);
            const words = cleaned.split(' ');
            let lines = 1;
            let currentLineW = 0;
            const spaceW = this._estimateZplTextWidthDots(' ', fontH);

            for (const word of words) {
                const wordW = this._estimateZplTextWidthDots(word, fontH);
                if (currentLineW === 0) {
                    if (wordW <= safeWidth) {
                        currentLineW = wordW;
                    } else {
                        const tokenLines = Math.ceil(wordW / safeWidth);
                        lines += tokenLines - 1;
                        currentLineW = wordW - (tokenLines - 1) * safeWidth;
                    }
                } else if (currentLineW + spaceW + wordW <= safeWidth) {
                    currentLineW += spaceW + wordW;
                } else {
                    lines += 1;
                    if (wordW <= safeWidth) {
                        currentLineW = wordW;
                    } else {
                        const tokenLines = Math.ceil(wordW / safeWidth);
                        lines += tokenLines - 1;
                        currentLineW = wordW - (tokenLines - 1) * safeWidth;
                    }
                }
            }
            return lines;
        },

        /**
         * Fit label name into the right-hand ^FB box without ZPL last-line overprinting.
         * Keeps the compact y=45 / 2-line layout for short names, expands maxLines across
         * the full right column height for multi-line names, scales font down if needed,
         * and safely truncates with "..." only for extremely long names.
         */
        _fitZplNameBlock(rawName, { textW, heightDots, hScale, codeY }) {
            const cleaned = String(rawName || '')
                .replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            const baseFontH = Math.max(20, Math.round(30 * hScale));
            const baseLineSpacing = Math.max(2, Math.round(4 * hScale));
            const bottomPad = Math.max(10, Math.round(15 * hScale));

            const baseLines = this._estimateZplWrappedLines(cleaned, baseFontH, textW);
            const singleLineW = this._estimateZplTextWidthDots(cleaned, baseFontH);
            if (baseLines === 1 && singleLineW <= textW * 0.8) {
                return {
                    text: cleaned,
                    fontH: baseFontH,
                    lineSpacing: baseLineSpacing,
                    textY: Math.max(codeY, Math.round(45 * hScale)),
                    maxLines: 2
                };
            }

            const multiTextY = Math.max(codeY, Math.round(22 * hScale));
            const availH = Math.max(baseFontH * 2, heightDots - multiTextY - bottomPad);
            const minFontH = Math.max(14, Math.round(18 * hScale));
            const scaleSteps = [1.0, 0.86, 0.74, 0.62];

            for (const factor of scaleSteps) {
                const fontH = Math.max(minFontH, Math.round(baseFontH * factor));
                const lineSpacing = Math.max(2, Math.round(baseLineSpacing * factor));
                const maxFitLines = Math.max(2, Math.floor((availH + lineSpacing) / (fontH + lineSpacing)));
                const estLines = this._estimateZplWrappedLines(cleaned, fontH, textW * 0.92);

                if (estLines <= maxFitLines) {
                    return {
                        text: cleaned,
                        fontH,
                        lineSpacing,
                        textY: estLines <= 2 ? Math.max(codeY, Math.round(45 * hScale)) : multiTextY,
                        maxLines: maxFitLines
                    };
                }
            }

            const fontH = minFontH;
            const lineSpacing = Math.max(2, Math.round(baseLineSpacing * 0.65));
            const maxFitLines = Math.max(2, Math.floor((availH + lineSpacing) / (fontH + lineSpacing)));
            let truncated = cleaned;
            while (truncated.length > 4 && this._estimateZplWrappedLines(`${truncated}...`, fontH, textW * 0.88) > maxFitLines) {
                truncated = truncated.slice(0, -1).trimEnd();
            }

            return {
                text: `${truncated}...`,
                fontH,
                lineSpacing,
                textY: multiTextY,
                maxLines: maxFitLines
            };
        },

        /**
         * Build ready-to-print ZPL II script for Zebra thermal printers (e.g., ZD421t-HC).
         * @param {Object} [options={}]
         * @returns {string} ZPL II payload
         */
        generateZpl(options = {}) {
            const uri = String(options.uri || this._currentUri || '').trim();
            const uuid = String(options.uuid || this._currentUuid || '').trim();
            const fallbackName = this._entityType === 'project' ? 'MetaFold Project' : 'MetaFold Template';
            const rawName = options.name !== undefined
                ? options.name
                : (this._entityName || this._currentTemplate?.name || fallbackName);
            const format = (options.format || this._format) === 'datamatrix' ? 'datamatrix' : 'qr';
            const includeLabel = options.includeLabel !== undefined
                ? Boolean(options.includeLabel)
                : Boolean(this._includeLabel);
            const presetKey = (options.preset && ZPL_PRESETS[options.preset]) ? options.preset : (this._zplPreset || '51x32');
            const preset = ZPL_PRESETS[presetKey] || ZPL_PRESETS['51x32'];
            const dpi = Number(options.dpi !== undefined ? options.dpi : this._zplDpi) === 300 ? 300 : 203;

            const dotsPerMm = dpi === 300 ? 12 : 8;
            const widthDots = dpi === 300
                ? (preset.widthDots300 || Math.round(preset.widthMm * dotsPerMm))
                : (preset.widthDots203 || Math.round(preset.widthMm * dotsPerMm));
            const heightDots = dpi === 300
                ? (preset.heightDots300 || Math.round(preset.heightMm * dotsPerMm))
                : (preset.heightDots203 || Math.round(preset.heightMm * dotsPerMm));

            const hScale = heightDots / 254;
            const blocks = [
                [
                    '^XA',
                    '^CI28',
                    `^PW${widthDots}`,
                    `^LL${heightDots}`,
                    '^LH0,0'
                ].join('\n')
            ];

            const renderTextBeside = includeLabel && preset.widthMm >= 40 && preset.heightMm >= 20;

            if (renderTextBeside) {
                const leftX = Math.max(12, Math.round(20 * hScale));
                const codeY = Math.max(10, Math.round(15 * hScale));
                const maxCodeDots = Math.round(140 * hScale);

                let codeBoxDots = 0;
                if (format === 'datamatrix') {
                    const dmModule = Math.max(2, Math.min(10, Math.floor(maxCodeDots / 26)));
                    codeBoxDots = dmModule * 26;
                    blocks.push([
                        `^FO${leftX},${codeY}`,
                        `^BXN,${dmModule},200`,
                        `^FD${uri}^FS`
                    ].join('\n'));
                } else {
                    const qrMag = Math.max(2, Math.min(8, Math.floor(maxCodeDots / 33)));
                    codeBoxDots = qrMag * 33;
                    blocks.push([
                        `^FO${leftX},${codeY}`,
                        `^BQN,2,${qrMag}`,
                        `^FDMA,${uri}^FS`
                    ].join('\n'));
                }

                if (uuid) {
                    const idLabelY = Math.max(codeY + codeBoxDots + Math.round(12 * hScale), Math.round(165 * hScale));
                    const idLabelFontH = Math.max(14, Math.round(17 * hScale));
                    const idValY = idLabelY + Math.round(22 * hScale);
                    const idValFontH = Math.max(16, Math.round(21 * hScale));
                    const shortUuid = this.escapeZplFieldData(uuid.slice(0, 8));

                    blocks.push([
                        `^FO${leftX},${idLabelY}`,
                        `^A0N,${idLabelFontH},${idLabelFontH}`,
                        '^FH\\^FDMetaFold-ID:^FS'
                    ].join('\n'));

                    blocks.push([
                        `^FO${leftX},${idValY}`,
                        `^A0N,${idValFontH},${idValFontH}`,
                        `^FH\\^FD${shortUuid}^FS`
                    ].join('\n'));
                }

                const minTextX = leftX + codeBoxDots + Math.round(30 * hScale);
                const maxTextX = Math.round(widthDots * 0.542);
                const textX = Math.max(minTextX, Math.min(Math.round(220 * hScale), maxTextX));
                const rightPad = Math.max(4, Math.round(6 * hScale));
                const textW = Math.max(60, widthDots - textX - rightPad);
                const fitted = this._fitZplNameBlock(rawName || fallbackName, {
                    textW,
                    heightDots,
                    hScale,
                    codeY
                });
                const safeName = this.escapeZplFieldData(fitted.text || fallbackName) || fallbackName;

                blocks.push([
                    `^FO${textX},${fitted.textY}`,
                    `^A0N,${fitted.fontH},${fitted.fontH}`,
                    `^FB${textW},${fitted.maxLines},${fitted.lineSpacing},L`,
                    `^FH\\^FD${safeName}^FS`
                ].join('\n'));
            } else {
                const margin = Math.min(Math.max(8, Math.round(2 * dotsPerMm)), Math.floor(heightDots * 0.12));
                const availH = Math.max(40, heightDots - margin * 2);

                if (format === 'datamatrix') {
                    const dmModule = Math.max(2, Math.min(10, Math.floor(availH / 26)));
                    const codeBoxDots = dmModule * 26;
                    const centerX = Math.max(margin, Math.round((widthDots - codeBoxDots) / 2));
                    const centerY = Math.max(6, Math.round((heightDots - codeBoxDots) / 2));
                    blocks.push([
                        `^FO${centerX},${centerY}`,
                        `^BXN,${dmModule},200`,
                        `^FD${uri}^FS`
                    ].join('\n'));
                } else {
                    const qrMag = Math.max(2, Math.min(8, Math.floor(availH / 33)));
                    const codeBoxDots = qrMag * 33;
                    const centerX = Math.max(margin, Math.round((widthDots - codeBoxDots) / 2));
                    const centerY = Math.max(6, Math.round((heightDots - codeBoxDots) / 2));
                    blocks.push([
                        `^FO${centerX},${centerY}`,
                        `^BQN,2,${qrMag}`,
                        `^FDMA,${uri}^FS`
                    ].join('\n'));
                }
            }

            blocks.push('^XZ');
            return blocks.join('\n\n');
        },

        async copyZpl(btnEl) {
            const zpl = this.generateZpl();
            await this.copyText(zpl, btnEl);
        },

        downloadZpl() {
            const zpl = this.generateZpl() + '\n';
            const slug = this._getFilenameSlug();
            this._downloadTextFile(`${slug}_${this._format}_${this._zplPreset}.zpl`, zpl, 'text/plain;charset=utf-8');
        },

        _downloadTextFile(filename, content, mimeType) {
            try {
                const blob = new Blob([content], { type: mimeType });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (err) {
                console.error('File download failed:', err);
            }
        },

        close() {
            this._isOpen = false;
            if (this._escHandler) {
                document.removeEventListener('keydown', this._escHandler);
                this._escHandler = null;
            }
            const existing = document.getElementById('mfTemplateQrModal');
            if (existing) existing.remove();
        },

        setFormat(format) {
            this._format = format === 'datamatrix' ? 'datamatrix' : 'qr';
            this._syncToggleButtons();
            this._refreshPreview();
        },

        setIncludeLabel(checked) {
            this._includeLabel = Boolean(checked);
            const captionEl = document.getElementById('mfTemplateQrCardLabel');
            if (captionEl) {
                captionEl.style.display = this._includeLabel ? 'block' : 'none';
            }
        },

        async copyText(text, btnEl) {
            if (!text) return;
            try {
                if (window.electronAPI?.copyToClipboard) {
                    await window.electronAPI.copyToClipboard(text);
                } else if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(text);
                }
                if (btnEl) {
                    const prev = btnEl.textContent;
                    btnEl.textContent = '✅ Copied';
                    setTimeout(() => { btnEl.textContent = prev; }, 1500);
                }
            } catch (err) {
                console.warn('Clipboard copy failed:', err);
            }
        },

        downloadSvg() {
            try {
                const matrix = this.encodeMatrix(this._currentUri, this._format);
                const svg = this.renderMatrixSvg(matrix, { quietZone: 3, sizePx: 400 });
                const slug = this._getFilenameSlug();
                this._downloadTextFile(`${slug}_${this._format}.svg`, svg, 'image/svg+xml;charset=utf-8');
            } catch (err) {
                console.error('SVG download failed:', err);
            }
        },

        downloadPng() {
            try {
                const matrix = this.encodeMatrix(this._currentUri, this._format);
                const w = matrix.getWidth();
                const h = matrix.getHeight();
                const quiet = 4;
                const totalCols = w + quiet * 2;
                const totalRows = h + quiet * 2;
                const scale = Math.max(8, Math.floor(480 / Math.max(totalCols, totalRows)));
                const codeW = totalCols * scale;
                const codeH = totalRows * scale;
                const labelBand = this._includeLabel ? 68 : 0;

                const canvas = document.createElement('canvas');
                canvas.width = codeW;
                canvas.height = codeH + labelBand;
                const ctx = canvas.getContext('2d');

                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                ctx.fillStyle = '#111827';
                for (let y = 0; y < h; y++) {
                    for (let x = 0; x < w; x++) {
                        if (matrix.get(x, y)) {
                            ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
                        }
                    }
                }

                if (this._includeLabel) {
                    const name = this._getDisplayName();
                    ctx.fillStyle = '#111827';
                    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText(name.slice(0, 36), canvas.width / 2, codeH + 20);

                    ctx.fillStyle = '#4b5563';
                    ctx.font = '13px monospace';
                    ctx.fillText(this._currentUuid || '', canvas.width / 2, codeH + 46);
                }

                const dataUrl = canvas.toDataURL('image/png');
                const slug = this._getFilenameSlug();
                const a = document.createElement('a');
                a.href = dataUrl;
                a.download = `${slug}_${this._format}.png`;
                document.body.appendChild(a);
                a.click();
                a.remove();
            } catch (err) {
                console.error('PNG download failed:', err);
            }
        },

        _syncToggleButtons() {
            const qrBtn = document.getElementById('mfQrModeBtn');
            const dmBtn = document.getElementById('mfDmModeBtn');
            if (qrBtn) qrBtn.classList.toggle('active', this._format === 'qr');
            if (dmBtn) dmBtn.classList.toggle('active', this._format === 'datamatrix');
        },

        _refreshPreview() {
            const previewEl = document.getElementById('mfTemplateQrSvgContainer');
            if (!previewEl) return;
            try {
                const matrix = this.encodeMatrix(this._currentUri, this._format);
                previewEl.innerHTML = this.renderMatrixSvg(matrix, { quietZone: 3, sizePx: 220 });
            } catch (err) {
                previewEl.innerHTML = `<div style="color:#dc2626; padding: 16px; font-size:0.85rem;">Error generating code: ${this._escHtml(err.message)}</div>`;
            }
        },

        _renderModal() {
            const existing = document.getElementById('mfTemplateQrModal');
            if (existing) existing.remove();

            const isProject = this._entityType === 'project';
            const name = this._getDisplayName();
            const modalTitle = isProject ? '📱 Project / Sample Label Code' : '📱 Template Label Code';
            const dialogAriaLabel = isProject ? 'Project Label Code' : 'Template QR Code';
            const includeLabelText = isProject ? 'Include project name on label' : 'Include template name on label';
            const printerCfg = this._getDirectPrintConfig();
            const printerTargetLabel = printerCfg.connectionType === 'network'
                ? (printerCfg.host ? `${printerCfg.host}:${printerCfg.port}` : 'Network printer not configured')
                : (printerCfg.printerName || 'No printer selected');
            const zplHintText = printerCfg.enabled
                ? `Direct print: ${printerTargetLabel}`
                : 'Prints code + name natively on ZPL thermal printers';

            const modal = document.createElement('div');
            modal.id = 'mfTemplateQrModal';
            modal.className = 'mf-qr-modal-overlay';

            modal.innerHTML = `
                <div class="mf-qr-modal-card" role="dialog" aria-modal="true" aria-label="${dialogAriaLabel}">
                    <div class="mf-qr-modal-header">
                        <div>
                            <h3 style="margin: 0; font-size: 1.08rem;">${modalTitle}</h3>
                            <div class="mf-qr-modal-subtitle">${this._escHtml(name)}</div>
                        </div>
                        <button type="button" id="mfQrCloseBtn" class="mf-qr-close-btn" title="Close (Esc)">&times;</button>
                    </div>

                    <div class="mf-qr-mode-tabs">
                        <button type="button" id="mfQrModeBtn" class="mf-qr-mode-btn ${this._format === 'qr' ? 'active' : ''}">QR Code</button>
                        <button type="button" id="mfDmModeBtn" class="mf-qr-mode-btn ${this._format === 'datamatrix' ? 'active' : ''}">DataMatrix (Mini-Label)</button>
                    </div>

                    <div class="mf-qr-preview-box">
                        <div id="mfTemplateQrSvgContainer" style="display:flex; justify-content:center;"></div>
                        <div id="mfTemplateQrCardLabel" style="display:${this._includeLabel ? 'block' : 'none'}; margin-top: 8px; text-align:center;">
                            <div style="font-weight:700; color:#111827; font-size:0.9rem;">${this._escHtml(name)}</div>
                            <div style="font-family:monospace; color:#4b5563; font-size:0.72rem; margin-top:2px;">${this._escHtml(this._currentUuid)}</div>
                        </div>
                    </div>

                    <label class="mf-qr-label-toggle">
                        <input type="checkbox" id="mfQrIncludeLabelCb" ${this._includeLabel ? 'checked' : ''}>
                        <span>${includeLabelText}</span>
                    </label>

                    <div class="mf-qr-copy-fields">
                        <div class="mf-qr-copy-row">
                            <span class="mf-qr-copy-key" title="Compact MetaFold URI encoded inside the QR / DataMatrix code">Code</span>
                            <code class="mf-qr-copy-val">${this._escHtml(this._currentUri)}</code>
                            <button type="button" id="mfQrCopyUriBtn" class="btn btn-secondary btn-small">📋 Copy</button>
                        </div>
                        <div class="mf-qr-copy-row">
                            <span class="mf-qr-copy-key">UUID</span>
                            <code class="mf-qr-copy-val">${this._escHtml(this._currentUuid)}</code>
                            <button type="button" id="mfQrCopyUuidBtn" class="btn btn-secondary btn-small">📋 Copy</button>
                        </div>
                    </div>

                    <div class="mf-qr-zpl-box">
                        <div class="mf-qr-zpl-header">
                            <span>🦓 Zebra ZPL (ZD421)</span>
                            <span class="mf-qr-zpl-hint">${this._escHtml(zplHintText)}</span>
                        </div>
                        <div class="mf-qr-zpl-controls">
                            <select id="mfQrZplPreset" class="mf-qr-zpl-select" aria-label="Label size">
                                ${Object.entries(ZPL_PRESETS).map(([k, p]) =>
                                    `<option value="${k}" ${this._zplPreset === k ? 'selected' : ''}>${p.label}</option>`
                                ).join('')}
                            </select>
                            <select id="mfQrZplDpi" class="mf-qr-zpl-select mf-qr-zpl-dpi" aria-label="Printer DPI">
                                <option value="203" ${this._zplDpi === 203 ? 'selected' : ''}>203 dpi</option>
                                <option value="300" ${this._zplDpi === 300 ? 'selected' : ''}>300 dpi</option>
                            </select>
                            ${printerCfg.enabled ? `<button type="button" id="mfQrDirectPrintBtn" class="btn btn-primary btn-small mf-qr-zpl-print-btn" title="Send ZPL directly to ${this._escHtml(printerTargetLabel)}">🖨️ Print</button>` : ''}
                            <button type="button" id="mfQrCopyZplBtn" class="btn btn-secondary btn-small">📋 Copy ZPL</button>
                            <button type="button" id="mfQrDownloadZplBtn" class="btn btn-secondary btn-small" title="Download as .zpl file">⬇️ .zpl</button>
                        </div>
                        <div id="mfQrDirectPrintStatus" class="mf-qr-zpl-status" style="display:none;"></div>
                    </div>

                    <div class="mf-qr-modal-footer">
                        <button type="button" id="mfQrDownloadPngBtn" class="btn btn-secondary btn-small">🖼️ Download PNG</button>
                        <button type="button" id="mfQrDownloadSvgBtn" class="btn btn-secondary btn-small">⬇️ Download SVG</button>
                        <button type="button" id="mfQrDoneBtn" class="btn btn-small" style="margin-left:auto;">Close</button>
                    </div>
                </div>
            `;

            document.body.appendChild(modal);

            modal.addEventListener('click', (e) => {
                if (e.target === modal) this.close();
            });
            document.getElementById('mfQrCloseBtn')?.addEventListener('click', () => this.close());
            document.getElementById('mfQrDoneBtn')?.addEventListener('click', () => this.close());
            document.getElementById('mfQrModeBtn')?.addEventListener('click', () => this.setFormat('qr'));
            document.getElementById('mfDmModeBtn')?.addEventListener('click', () => this.setFormat('datamatrix'));
            document.getElementById('mfQrIncludeLabelCb')?.addEventListener('change', (e) => this.setIncludeLabel(e.target.checked));
            document.getElementById('mfQrCopyUriBtn')?.addEventListener('click', (e) => this.copyText(this._currentUri, e.currentTarget));
            document.getElementById('mfQrCopyUuidBtn')?.addEventListener('click', (e) => this.copyText(this._currentUuid, e.currentTarget));
            document.getElementById('mfQrZplPreset')?.addEventListener('change', (e) => this.setZplPreset(e.target.value));
            document.getElementById('mfQrZplDpi')?.addEventListener('change', (e) => this.setZplDpi(e.target.value));
            document.getElementById('mfQrDirectPrintBtn')?.addEventListener('click', (e) => this.printZplDirect(e.currentTarget));
            document.getElementById('mfQrCopyZplBtn')?.addEventListener('click', (e) => this.copyZpl(e.currentTarget));
            document.getElementById('mfQrDownloadZplBtn')?.addEventListener('click', () => this.downloadZpl());
            document.getElementById('mfQrDownloadPngBtn')?.addEventListener('click', () => this.downloadPng());
            document.getElementById('mfQrDownloadSvgBtn')?.addEventListener('click', () => this.downloadSvg());

            this._escHandler = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    this.close();
                }
            };
            document.addEventListener('keydown', this._escHandler);
        }
    };

    return templateQrModal;
}));
