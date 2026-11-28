/**
 * MetaFold Unified Scan Router & Smart HID Scanner Listener
 *
 * Central entry point for all scanned Template (`metafold:tpl:<uuid>`) and Project
 * (`metafold:proj:<uuid>`) codes coming from:
 * - Start-screen quick scan bar
 * - Left-sidebar header Scan button & Unified Quick-Scan modal (HID + Camera)
 * - Open-template "📥 Scan Project" button
 * - Global background handheld/HID keyboard-burst listener (when no input is focused)
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.scanRouter = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const GLOBAL_HID_STORAGE_KEY = 'metafold_global_hid_scanner_enabled';
    const HID_MAX_GAP_MS = 65;
    const HID_RAW_UUID_AVG_GAP_MS = 45;
    const HID_MAX_BUFFER_LEN = 220;

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    const scanRouter = {
        _initialized: false,
        _globalHidEnabled: true,
        _layoutHintShown: false,
        _hidBuffer: '',
        _hidLastTime: 0,
        _hidGaps: [],
        _escHandler: null,
        _keydownHandler: null,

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

        _notify(message, type = 'info') {
            if (typeof window === 'undefined') return;
            if (type === 'error' && window.app?.showError) {
                window.app.showError(message);
                return;
            }
            if (type === 'success' && window.app?.showSuccess) {
                window.app.showSuccess(message);
                return;
            }
            if (type === 'info' && window.appUtils?.showInfo) {
                window.appUtils.showInfo(message);
                return;
            }
            if (window.app?.showSuccess) {
                window.app.showSuccess(message);
            }
        },

        isGlobalHidEnabled() {
            try {
                if (typeof localStorage !== 'undefined') {
                    const stored = localStorage.getItem(GLOBAL_HID_STORAGE_KEY);
                    if (stored === 'false') return false;
                    if (stored === 'true') return true;
                }
            } catch (_) {}
            return this._globalHidEnabled;
        },

        setGlobalHidEnabled(enabled) {
            this._globalHidEnabled = Boolean(enabled);
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(GLOBAL_HID_STORAGE_KEY, this._globalHidEnabled ? 'true' : 'false');
                }
            } catch (_) {}
        },

        _isEditableTarget(el) {
            if (!el) return false;
            const tag = (el.tagName || '').toUpperCase();
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
            if (el.isContentEditable) return true;
            return false;
        },

        _isBlockingModalOpen() {
            if (typeof document === 'undefined') return false;
            const ids = [
                'mfCodeScannerModal',
                'mfQuickScanModal',
                'mfProjectImportModal',
                'mfScannedProjectActionsModal',
                'mfScanNotFoundModal',
                'mfTemplateQrModal'
            ];
            for (const id of ids) {
                if (document.getElementById(id)) return true;
            }
            const legacyModals = ['settingsModal', 'templateModal', 'loginModal', 'facetSearchModal', 'uploadTemplateModal'];
            for (const id of legacyModals) {
                const m = document.getElementById(id);
                if (m && m.style && m.style.display && m.style.display !== 'none') {
                    return true;
                }
            }
            return false;
        },

        _resetHidBuffer() {
            this._hidBuffer = '';
            this._hidLastTime = 0;
            this._hidGaps = [];
        },

        /**
         * Initialize global background handheld/HID listener and F2 shortcut (idempotent).
         */
        init() {
            this._globalHidEnabled = this.isGlobalHidEnabled();
            if (this._initialized || typeof document === 'undefined') return;

            this._keydownHandler = (e) => {
                // F2 quick shortcut to open scan modal when no modal is blocking
                if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    if (!this._isBlockingModalOpen()) {
                        e.preventDefault();
                        this.openScanModal();
                    }
                    return;
                }

                if (!this.isGlobalHidEnabled()) {
                    this._resetHidBuffer();
                    return;
                }
                if (e.ctrlKey || e.metaKey || e.altKey) {
                    this._resetHidBuffer();
                    return;
                }
                if (this._isEditableTarget(document.activeElement) || this._isBlockingModalOpen()) {
                    this._resetHidBuffer();
                    return;
                }

                const now = Date.now();

                if (e.key === 'Enter') {
                    const buffered = this._hidBuffer.trim();
                    const gaps = this._hidGaps;
                    this._resetHidBuffer();

                    if (buffered.length < 36) return;

                    const helper = this._getUuidHelper();
                    const parsed = helper?.parseAnyCode?.(buffered);
                    if (!parsed || !parsed.matched) return;

                    // Require rapid scanner-like average cadence for bare UUIDs without prefix
                    if (parsed.kind === 'ambiguous_uuid' && gaps.length > 0) {
                        const avgGap = gaps.reduce((sum, g) => sum + g, 0) / gaps.length;
                        if (avgGap > HID_RAW_UUID_AVG_GAP_MS) return;
                    }

                    e.preventDefault();
                    e.stopPropagation();
                    this.handleScannedCode(buffered, { source: 'global_hid' });
                    return;
                }

                if (typeof e.key === 'string' && e.key.length === 1) {
                    if (this._hidLastTime > 0) {
                        const gap = now - this._hidLastTime;
                        if (gap > HID_MAX_GAP_MS) {
                            this._hidBuffer = e.key;
                            this._hidGaps = [];
                            this._hidLastTime = now;
                            return;
                        }
                        this._hidGaps.push(gap);
                    }
                    this._hidBuffer += e.key;
                    this._hidLastTime = now;
                    if (this._hidBuffer.length > HID_MAX_BUFFER_LEN) {
                        this._resetHidBuffer();
                    }
                }
            };

            document.addEventListener('keydown', this._keydownHandler);
            this._initialized = true;
        },

        _hasUnsavedFormChanges(template) {
            if (!template || template.isLoadedProject) return false;
            if (typeof window === 'undefined' || !window.projectFieldImporter || !window.experimentForm) return false;
            const fields = window.projectFieldImporter.extractTemplateFields(template);
            const current = window.projectFieldImporter.readCurrentFormValues(template);
            for (const f of fields) {
                const curr = current[f.fieldKey];
                const def = f.defaultValue ?? '';
                const normCurr = Array.isArray(curr) ? JSON.stringify(curr) : String(curr ?? '').trim();
                const normDef = Array.isArray(def) ? JSON.stringify(def) : String(def ?? '').trim();
                if (normCurr !== '' && normCurr !== normDef) {
                    return true;
                }
            }
            return false;
        },

        async _findLocalTemplateOnly(uuid) {
            const helper = this._getUuidHelper();
            const tm = typeof window !== 'undefined' ? window.templateManager : null;
            if (!tm || !helper) return null;

            const matchesUuid = (t) => {
                const u = helper.normalizeUuid(t?.uuid);
                if (u && u === uuid) return true;
                const idU = helper.normalizeUuid(t?.id);
                return Boolean(idU && idU === uuid);
            };

            if (Array.isArray(tm.templates)) {
                const own = tm.templates.find(matchesUuid);
                if (own) return { source: 'local_own', template: own };
            }

            if ((!Array.isArray(tm.groupTemplates) || tm.groupTemplates.length === 0) && typeof tm.loadGroupTemplates === 'function') {
                try {
                    await tm.loadGroupTemplates();
                } catch (_) {}
            }
            if (Array.isArray(tm.groupTemplates)) {
                const grp = tm.groupTemplates.find(matchesUuid);
                if (grp) return { source: 'local_group', template: grp };
            }

            return null;
        },

        async _routeTemplateCode(codeOrUuid, openTemplate) {
            if (typeof window === 'undefined' || !window.templateResolver) {
                return { success: false, reason: 'missing_resolver' };
            }

            if (typeof window.switchMainTab === 'function') {
                window.switchMainTab('create');
            }

            if (openTemplate && this._hasUnsavedFormChanges(openTemplate)) {
                const helper = this._getUuidHelper();
                const parsed = helper?.parseTemplateCode?.(codeOrUuid);
                const sameTemplate = parsed?.uuid && helper.normalizeUuid(openTemplate.uuid) === parsed.uuid;
                if (!sameTemplate && typeof window.confirm === 'function') {
                    const proceed = window.confirm(
                        `Switch from "${openTemplate.name}" to the scanned template?\n\nUnsaved inputs in the current form will be cleared.`
                    );
                    if (!proceed) {
                        return { success: false, reason: 'cancelled' };
                    }
                }
            }

            if (window.projectManager?.clearExtendContext && window.projectManager?.extendContext?.active) {
                window.projectManager.clearExtendContext(false);
            }

            return await window.templateResolver.resolveAndOpen(codeOrUuid);
        },

        async _routeProjectCode(codeOrUuid, { hasOpenTemplate, isExtendActive }) {
            if (typeof window === 'undefined' || !window.projectResolver) {
                return { success: false, reason: 'missing_project_resolver' };
            }

            const resolved = await window.projectResolver.findProjectByUuid(codeOrUuid);
            if (!resolved.found) {
                this.openProjectNotFoundModal(resolved.uuid || codeOrUuid);
                return { success: false, reason: 'project_not_found', uuid: resolved.uuid };
            }

            if (hasOpenTemplate && !isExtendActive && window.projectFieldImporter) {
                if (typeof window.switchMainTab === 'function') {
                    window.switchMainTab('create');
                }
                window.projectFieldImporter.openImportModalForProject(resolved);
                return { success: true, action: 'import_fields', project: resolved };
            }

            this.openProjectActionsModal(resolved);
            return { success: true, action: 'project_actions', project: resolved };
        },

        /**
         * Central context-aware router for any scanned template/project code or UUID.
         * @param {string} rawInput
         * @param {Object} [options={}]
         * @param {'auto'|'template'|'project_import'} [options.mode='auto']
         * @param {string} [options.source]
         */
        async handleScannedCode(rawInput, options = {}) {
            const helper = this._getUuidHelper();
            if (!helper) {
                this._notify('UUID helper is not loaded.', 'error');
                return { success: false, reason: 'missing_helper' };
            }

            const parsed = helper.parseAnyCode(rawInput);
            if (!parsed.matched || !parsed.uuid) {
                const msg = 'Scanned code is not a valid MetaFold Template or Project code.';
                this._notify(msg, 'error');
                return { success: false, reason: 'invalid_code', message: msg };
            }

            if (parsed.layoutCorrected && !this._layoutHintShown) {
                this._layoutHintShown = true;
                this._notify('Barcode scanner keyboard layout mismatch auto-corrected (Ö→:, ß→-).', 'info');
            }

            const currentTpl = typeof window !== 'undefined' ? window.templateManager?.currentTemplate : null;
            const hasOpenTemplate = Boolean(currentTpl && !currentTpl.isLoadedProject);
            const isExtendActive = Boolean(typeof window !== 'undefined' && window.projectManager?.extendContext?.active);
            const mode = options.mode || 'auto';

            // Explicit project_import mode (from "📥 Scan Project" inside an open template)
            if (mode === 'project_import') {
                if (parsed.kind === 'template') {
                    const msg = 'This is a Template code (metafold:tpl:...), not a Project code.';
                    this._notify(msg, 'error');
                    return { success: false, reason: 'wrong_entity_type', message: msg };
                }
                return await this._routeProjectCode(parsed.normalizedInput || parsed.uuid, {
                    hasOpenTemplate: true,
                    isExtendActive: false
                });
            }

            // Explicit template mode (e.g. from left-sidebar template search scanner)
            if (mode === 'template') {
                if (parsed.kind === 'project') {
                    const msg = 'This is a Project code (metafold:proj:...), not a Template code.';
                    this._notify(msg, 'error');
                    return { success: false, reason: 'wrong_entity_type', message: msg };
                }
                return await this._routeTemplateCode(parsed.normalizedInput || parsed.uuid, hasOpenTemplate ? currentTpl : null);
            }

            // Auto mode: explicit prefix wins
            if (parsed.kind === 'template') {
                return await this._routeTemplateCode(parsed.normalizedInput, hasOpenTemplate ? currentTpl : null);
            }

            if (parsed.kind === 'project') {
                return await this._routeProjectCode(parsed.normalizedInput, { hasOpenTemplate, isExtendActive });
            }

            // Ambiguous bare UUID
            if (parsed.kind === 'ambiguous_uuid') {
                if (hasOpenTemplate && !isExtendActive && typeof window !== 'undefined' && window.projectResolver) {
                    const projHit = await window.projectResolver.findProjectByUuid(parsed.uuid);
                    if (projHit.found) {
                        window.projectFieldImporter?.openImportModalForProject(projHit);
                        return { success: true, action: 'import_fields', project: projHit };
                    }
                    return await this._routeTemplateCode(parsed.uuid, currentTpl);
                }

                // No open template: check local templates -> local projects -> remote template repos
                const localTpl = await this._findLocalTemplateOnly(parsed.uuid);
                if (localTpl) {
                    return await this._routeTemplateCode(parsed.uuid, null);
                }

                if (typeof window !== 'undefined' && window.projectResolver) {
                    const projHit = await window.projectResolver.findProjectByUuid(parsed.uuid);
                    if (projHit.found) {
                        this.openProjectActionsModal(projHit);
                        return { success: true, action: 'project_actions', project: projHit };
                    }
                }

                return await this._routeTemplateCode(parsed.uuid, null);
            }

            return { success: false, reason: 'unhandled' };
        },

        // =================== UNIFIED QUICK-SCAN MODAL ===================

        closeScanModal() {
            if (typeof document === 'undefined') return;
            if (this._escHandler) {
                document.removeEventListener('keydown', this._escHandler);
                this._escHandler = null;
            }
            const m = document.getElementById('mfQuickScanModal');
            if (m) m.remove();
        },

        openScanModal(options = {}) {
            if (typeof document === 'undefined') return;
            this.closeScanModal();

            const mode = options.mode || 'auto';
            let title = '📷 Scan Template or Project Code';
            let subtitle = 'Scan with a handheld barcode scanner or use your camera.';
            let placeholder = 'Ready for barcode scanner (metafold:tpl:... / metafold:proj:...) or paste UUID';
            let cameraLabel = 'Template or Project Code';

            if (mode === 'project_import') {
                title = '📥 Scan Project to Import Fields';
                subtitle = 'Scan a project label (metafold:proj:...) to copy matching fields into the open template.';
                placeholder = 'Ready for barcode scanner (metafold:proj:...) or project UUID';
                cameraLabel = 'Project Code (metafold:proj:...)';
            } else if (mode === 'template') {
                title = '📄 Scan Template Code';
                subtitle = 'Scan a protocol/template QR or DataMatrix code to open it immediately.';
                placeholder = 'Ready for barcode scanner (metafold:tpl:...) or template UUID';
                cameraLabel = 'Template QR / DataMatrix';
            }

            const overlay = document.createElement('div');
            overlay.id = 'mfQuickScanModal';
            overlay.className = 'mf-qr-modal-overlay';
            overlay.innerHTML = `
                <div class="mf-qr-modal-card mf-quick-scan-card" role="dialog" aria-modal="true" aria-label="${escHtml(title)}">
                    <div class="mf-qr-modal-header">
                        <div>
                            <h3 style="margin: 0; font-size: 1.06rem;">${escHtml(title)}</h3>
                            <div class="mf-qr-modal-subtitle">${escHtml(subtitle)}</div>
                        </div>
                        <button type="button" id="mfQuickScanCloseBtn" class="mf-qr-close-btn" title="Close (Esc)">&times;</button>
                    </div>

                    <div class="mf-quick-scan-hid-box">
                        <label for="mfQuickScanInput" class="mf-quick-scan-label">Handheld / Keyboard Scanner Input (Auto-Focused)</label>
                        <div class="mf-quick-scan-row">
                            <input type="text" id="mfQuickScanInput" class="mf-repo-input" placeholder="${escHtml(placeholder)}" autocomplete="off">
                            <button type="button" id="mfQuickScanGoBtn" class="btn btn-small">Open</button>
                        </div>
                    </div>

                    <div class="mf-quick-scan-divider"><span>or</span></div>

                    <button type="button" id="mfQuickScanCamBtn" class="btn btn-secondary mf-quick-scan-cam-btn">
                        📷 Scan with Webcam / Camera
                    </button>

                    <div class="mf-qr-modal-footer">
                        <span style="font-size:0.75rem; color:#9ca3af;">Tip: Press <code>F2</code> anytime or scan directly when no input is focused.</span>
                        <button type="button" id="mfQuickScanCancelBtn" class="btn btn-secondary btn-small" style="margin-left:auto;">Close</button>
                    </div>
                </div>
            `;

            document.body.appendChild(overlay);

            const inputEl = document.getElementById('mfQuickScanInput');
            const submit = async () => {
                const val = inputEl ? inputEl.value.trim() : '';
                if (!val) {
                    inputEl?.focus();
                    return;
                }
                this.closeScanModal();
                await this.handleScannedCode(val, { ...options, source: 'scan_modal_hid' });
            };

            inputEl?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    submit();
                }
            });
            document.getElementById('mfQuickScanGoBtn')?.addEventListener('click', submit);
            document.getElementById('mfQuickScanCamBtn')?.addEventListener('click', () => {
                this.closeScanModal();
                if (!window.codeScannerModal?.open) {
                    this._notify('Camera code scanner is not available.', 'error');
                    return;
                }
                window.codeScannerModal.open({
                    fieldLabel: cameraLabel,
                    onDetected: async (decoded) => {
                        await this.handleScannedCode(decoded, { ...options, source: 'camera' });
                    }
                });
            });

            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) this.closeScanModal();
            });
            document.getElementById('mfQuickScanCloseBtn')?.addEventListener('click', () => this.closeScanModal());
            document.getElementById('mfQuickScanCancelBtn')?.addEventListener('click', () => this.closeScanModal());

            this._escHandler = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    this.closeScanModal();
                }
            };
            document.addEventListener('keydown', this._escHandler);

            setTimeout(() => inputEl?.focus(), 20);
        },

        // =================== START-SCREEN SCANNED PROJECT ACTIONS ===================

        closeProjectActionsModal() {
            if (typeof document === 'undefined') return;
            const m = document.getElementById('mfScannedProjectActionsModal');
            if (m) m.remove();
        },

        openProjectActionsModal(resolved) {
            if (typeof document === 'undefined' || !resolved) return;
            this.closeProjectActionsModal();

            const tplRef = window.projectResolver?.extractTemplateRef?.(resolved) || null;
            const tplName = tplRef?.name || resolved.metadata?.template?.name || resolved.metadata?.templateInfo?.name || null;

            const overlay = document.createElement('div');
            overlay.id = 'mfScannedProjectActionsModal';
            overlay.className = 'mf-qr-modal-overlay';

            overlay.innerHTML = `
                <div class="mf-qr-modal-card" role="dialog" aria-modal="true" aria-label="Scanned Project Actions">
                    <div class="mf-qr-modal-header">
                        <div>
                            <h3 style="margin: 0; font-size: 1.06rem;">Project found</h3>
                            <div class="mf-qr-modal-subtitle">${escHtml(resolved.projectName)}</div>
                        </div>
                        <button type="button" id="mfProjActCloseBtn" class="mf-qr-close-btn" title="Close (Esc)">&times;</button>
                    </div>

                    <div class="mf-quick-scan-meta">
                        ${resolved.uuid ? `<div><strong>UUID:</strong> <code>${escHtml(resolved.uuid)}</code></div>` : ''}
                        ${resolved.projectDir ? `<div><strong>Path:</strong> <code>${escHtml(resolved.projectDir)}</code></div>` : ''}
                        ${tplName ? `<div><strong>Template:</strong> ${escHtml(tplName)}</div>` : ''}
                    </div>

                    <div class="mf-quick-scan-actions">
                        <button type="button" id="mfProjActLoadBtn" class="create-action-tile mf-quick-action-btn">
                            <span class="mf-quick-action-icon" aria-hidden="true">
                                <svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M9.5 2.5H4a1.2 1.2 0 0 0-1.2 1.2v8.6A1.2 1.2 0 0 0 4 13.5h8a1.2 1.2 0 0 0 1.2-1.2V7"/>
                                    <path d="M11.6 2.2l2.2 2.2-5.4 5.4-2.6.5.5-2.6 5.3-5.5z"/>
                                </svg>
                            </span>
                            <span class="mf-quick-action-body">
                                <span class="mf-quick-action-title">Load &amp; edit</span>
                                <span class="mf-quick-action-desc">Open the existing metadata to edit it or send it to integrations</span>
                            </span>
                        </button>
                        <button type="button" id="mfProjActExtendBtn" class="create-action-tile mf-quick-action-btn">
                            <span class="mf-quick-action-icon" aria-hidden="true">
                                <svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M1.5 4.2A1.2 1.2 0 0 1 2.7 3h3.2l1.4 1.6h6a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H2.7a1.2 1.2 0 0 1-1.2-1.2V4.2z"/>
                                    <path d="M8 7.2v3.6M6.2 9h3.6"/>
                                </svg>
                            </span>
                            <span class="mf-quick-action-body">
                                <span class="mf-quick-action-title">Extend with another template</span>
                                <span class="mf-quick-action-desc">Pick a template to add its fields to this project</span>
                            </span>
                        </button>
                        <button type="button" id="mfProjActDiscoverBtn" class="create-action-tile mf-quick-action-btn">
                            <span class="mf-quick-action-icon" aria-hidden="true">
                                <svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                                    <circle cx="7" cy="7" r="4.5"/>
                                    <path d="M10.5 10.5L14 14"/>
                                </svg>
                            </span>
                            <span class="mf-quick-action-body">
                                <span class="mf-quick-action-title">Show in Discover</span>
                                <span class="mf-quick-action-desc">Select this project in the project table</span>
                            </span>
                        </button>
                        ${tplRef ? `
                            <button type="button" id="mfProjActReuseBtn" class="create-action-tile mf-quick-action-btn">
                                <span class="mf-quick-action-icon" aria-hidden="true">
                                    <svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                                        <rect x="5.2" y="5.2" width="8.3" height="8.3" rx="1.4"/>
                                        <path d="M10.8 5.2V3.7A1.2 1.2 0 0 0 9.6 2.5H3.7A1.2 1.2 0 0 0 2.5 3.7v5.9a1.2 1.2 0 0 0 1.2 1.2h1.5"/>
                                    </svg>
                                </span>
                                <span class="mf-quick-action-body">
                                    <span class="mf-quick-action-title">Reuse as new project</span>
                                    <span class="mf-quick-action-desc">Start a new project from "${escHtml(tplName || 'the original template')}" with this project's values</span>
                                </span>
                            </button>
                        ` : ''}
                    </div>

                    <div class="mf-qr-modal-footer">
                        <button type="button" id="mfProjActCancelBtn" class="btn btn-secondary btn-small" style="margin-left:auto;">Cancel</button>
                    </div>
                </div>
            `;

            document.body.appendChild(overlay);

            const close = () => {
                document.removeEventListener('keydown', onEsc);
                this.closeProjectActionsModal();
            };
            const onEsc = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    close();
                }
            };
            document.addEventListener('keydown', onEsc);

            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) close();
            });
            document.getElementById('mfProjActCloseBtn')?.addEventListener('click', close);
            document.getElementById('mfProjActCancelBtn')?.addEventListener('click', close);

            document.getElementById('mfProjActLoadBtn')?.addEventListener('click', async () => {
                close();
                await window.projectResolver.loadProjectForEditing(resolved);
            });
            document.getElementById('mfProjActExtendBtn')?.addEventListener('click', async () => {
                close();
                await window.projectResolver.startExtendForResolvedProject(resolved);
            });
            document.getElementById('mfProjActDiscoverBtn')?.addEventListener('click', async () => {
                close();
                await window.projectResolver.revealInDiscover(resolved);
            });
            document.getElementById('mfProjActReuseBtn')?.addEventListener('click', async () => {
                close();
                if (typeof window.switchMainTab === 'function') window.switchMainTab('create');
                if (window.projectManager?.clearExtendContext && window.projectManager?.extendContext?.active) {
                    window.projectManager.clearExtendContext(false);
                }

                const tplRes = await window.projectResolver?.resolveAndOpenTemplateForProject?.(resolved);
                if (!tplRes || !tplRes.success) {
                    this._notify(tplRes?.message || 'Original template could not be found.', 'error');
                    return;
                }

                // Wait briefly for experimentForm.render() to finish mounting DOM inputs
                await new Promise(resolve => setTimeout(resolve, 40));

                // Ensure the user does not accidentally keep the scanned project's own name
                const projectNameEl = document.getElementById('projectName');
                if (projectNameEl && resolved.projectName && projectNameEl.value.trim() === resolved.projectName.trim()) {
                    projectNameEl.value = '';
                    projectNameEl.dispatchEvent(new Event('input', { bubbles: true }));
                }

                if (window.projectFieldImporter) {
                    window.projectFieldImporter.openImportModalForProject(resolved, {
                        preferSourceValues: true,
                        modalTitle: '🔄 Reuse Project Values in New Project'
                    });
                }
            });
        },

        // =================== PROJECT NOT FOUND MODAL ===================

        openProjectNotFoundModal(uuidOrCode) {
            if (typeof document === 'undefined') return;
            const existing = document.getElementById('mfScanNotFoundModal');
            if (existing) existing.remove();

            const overlay = document.createElement('div');
            overlay.id = 'mfScanNotFoundModal';
            overlay.className = 'mf-qr-modal-overlay';
            overlay.innerHTML = `
                <div class="mf-qr-modal-card" role="dialog" aria-modal="true" aria-label="Project Not Found in Index">
                    <div class="mf-qr-modal-header">
                        <div>
                            <h3 style="margin: 0; font-size: 1.06rem;">🔍 Project Not in User Index</h3>
                            <div class="mf-qr-modal-subtitle">UUID: <code>${escHtml(uuidOrCode)}</code></div>
                        </div>
                        <button type="button" id="mfNotFoundCloseBtn" class="mf-qr-close-btn">&times;</button>
                    </div>
                    <p style="margin: 0; font-size: 0.86rem; line-height: 1.5;">
                        This project UUID was not found in your local Living User Index (<code>user_index.json</code>).
                        You can scan a folder to index existing projects, or pick the project's metadata JSON file manually.
                    </p>
                    <div class="mf-qr-modal-footer">
                        <button type="button" id="mfNotFoundScanDirBtn" class="btn btn-small">📂 Scan Folder to Index</button>
                        <button type="button" id="mfNotFoundPickJsonBtn" class="btn btn-secondary btn-small">📄 Choose Metadata JSON</button>
                        <button type="button" id="mfNotFoundCancelBtn" class="btn btn-secondary btn-small" style="margin-left:auto;">Close</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);

            const close = () => {
                document.removeEventListener('keydown', onEsc);
                overlay.remove();
            };
            const onEsc = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    close();
                }
            };
            document.addEventListener('keydown', onEsc);

            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) close();
            });
            document.getElementById('mfNotFoundCloseBtn')?.addEventListener('click', close);
            document.getElementById('mfNotFoundCancelBtn')?.addEventListener('click', close);

            document.getElementById('mfNotFoundScanDirBtn')?.addEventListener('click', async () => {
                close();
                if (window.switchMainTab) window.switchMainTab('discover');
                if (window.projectScanner?.scanDirectory) {
                    await window.projectScanner.scanDirectory();
                }
            });

            document.getElementById('mfNotFoundPickJsonBtn')?.addEventListener('click', async () => {
                close();
                if (!window.electronAPI?.loadJsonFile) return;
                const res = await window.electronAPI.loadJsonFile();
                if (!res || res.success === false || !res.content) return;

                const currentTpl = window.templateManager?.currentTemplate;
                const resolvedManual = {
                    found: true,
                    uuid: res.content.metafold_project_id || uuidOrCode,
                    projectName: res.content.projectName || res.fileName?.replace(/-metadata\.json$/i, '') || 'Selected Project',
                    projectDir: res.filePath ? res.filePath.replace(/[\\/][^\\/]+$/, '') : null,
                    metadata: res.content,
                    metadataFilePath: res.filePath || null,
                    metadataFileName: res.fileName || null,
                    source: 'disk',
                    offlineFallback: false
                };

                if (currentTpl && !currentTpl.isLoadedProject && window.projectFieldImporter) {
                    window.projectFieldImporter.openImportModalForProject(resolvedManual);
                } else {
                    this.openProjectActionsModal(resolvedManual);
                }
            });
        }
    };

    return scanRouter;
}));
