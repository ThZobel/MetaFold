/**
 * MetaFold Start Screen
 *
 * One intake for everything that starts from a folder: drop a folder onto the start screen
 * (or pick one with "Choose folder...").
 * - Folder contains MetaFold metadata  -> project actions (load, extend, show in Discover, reuse)
 * - Ordinary folder                    -> becomes the target folder; pick a template to tag it
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.startScreen = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    const startScreen = {
        _initialized: false,
        _dragDepth: 0,

        _notify(message, type = 'info') {
            if (typeof window === 'undefined') return;
            if (type === 'error' && window.app?.showError) {
                window.app.showError(message);
            } else if (window.app?.showSuccess) {
                window.app.showSuccess(message);
            }
        },

        _hasFiles(event) {
            const types = event && event.dataTransfer && event.dataTransfer.types;
            return Boolean(types) && Array.prototype.indexOf.call(types, 'Files') !== -1;
        },

        /**
         * Wire the drop zone and folder chip (idempotent). Call after components are mounted.
         */
        init() {
            if (this._initialized || typeof document === 'undefined') return;
            this._initialized = true;

            // Never let Electron navigate to a file that is dropped outside the drop zone
            ['dragover', 'drop'].forEach(type => {
                window.addEventListener(type, (e) => {
                    if (this._hasFiles(e)) e.preventDefault();
                });
            });

            const zone = document.getElementById('mfStartDropZone');
            if (zone) {
                zone.addEventListener('dragenter', (e) => {
                    if (!this._hasFiles(e)) return;
                    e.preventDefault();
                    this._dragDepth++;
                    zone.classList.add('is-dragover');
                });
                zone.addEventListener('dragover', (e) => {
                    if (!this._hasFiles(e)) return;
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
                });
                zone.addEventListener('dragleave', (e) => {
                    if (!this._hasFiles(e)) return;
                    this._dragDepth = Math.max(0, this._dragDepth - 1);
                    if (this._dragDepth === 0) zone.classList.remove('is-dragover');
                });
                zone.addEventListener('drop', (e) => {
                    if (!this._hasFiles(e)) return;
                    e.preventDefault();
                    this._dragDepth = 0;
                    zone.classList.remove('is-dragover');
                    this.handleDrop(e.dataTransfer);
                });
            }

            window.addEventListener('folderContextChanged', () => this.renderFolderChip());
            window.addEventListener('derivedSourceContextChanged', () => this.renderDerivedChip());
            this.renderFolderChip();
            this.renderDerivedChip();
        },

        /** "Choose folder..." fallback when drag & drop is not available. */
        async chooseFolder() {
            if (typeof window === 'undefined' || !window.electronAPI?.selectFolder) {
                this._notify('Folder selection is only available in the desktop app.', 'error');
                return { success: false, reason: 'unavailable' };
            }
            const selected = await window.electronAPI.selectFolder();
            if (!selected) return { success: false, reason: 'cancelled' };
            return await this.handleFolder(selected);
        },

        async handleDrop(dataTransfer) {
            const files = Array.from((dataTransfer && dataTransfer.files) || []);
            if (files.length === 0) return { success: false, reason: 'empty' };

            const api = window.electronAPI;
            const droppedPath = api?.getPathForFile ? api.getPathForFile(files[0]) : (files[0].path || '');
            if (!droppedPath) {
                this._notify('Could not read the dropped item. Use "Choose folder…" instead.', 'error');
                return { success: false, reason: 'no_path' };
            }

            // A metadata file dropped directly counts as its folder
            if (/(-metadata\.json|ReadyToImport\.json)$/i.test(droppedPath)) {
                return await this.handleFolder(droppedPath.replace(/[\\/][^\\/]+$/, ''));
            }
            return await this.handleFolder(droppedPath, { droppedItem: true });
        },

        /**
         * Decide what to do with a folder.
         * @param {string} folderPath
         * @returns {Promise<Object>}
         */
        async handleFolder(folderPath, options = {}) {
            if (typeof window === 'undefined' || !window.projectResolver?.resolveFromFolder) {
                return { success: false, reason: 'missing_resolver' };
            }

            const res = await window.projectResolver.resolveFromFolder(folderPath);

            if (res.kind === 'cancelled') {
                return { success: false, reason: 'cancelled' };
            }
            if (res.kind === 'error') {
                const msg = options.droppedItem ? 'Please drop a folder, not a single file.' : res.message;
                this._notify(msg, 'error');
                return { success: false, reason: 'error', message: msg };
            }

            if (typeof window.switchMainTab === 'function') {
                window.switchMainTab('create');
            }

            if (res.kind === 'project') {
                window.projectManager?.clearFolderContext?.();
                window.scanRouter?.openProjectActionsModal?.(res.resolved);
                return { success: true, action: 'project_actions', project: res.resolved };
            }

            // Ordinary folder: use it as the target, template is chosen next
            window.projectManager?.setFolderContext?.({ dir: res.folderPath, name: res.folderName });
            return { success: true, action: 'folder_selected', folderPath: res.folderPath };
        },

        /** Shows the selected ordinary folder on the start screen. */
        renderFolderChip() {
            if (typeof document === 'undefined') return;
            const chip = document.getElementById('mfStartFolderChip');
            if (!chip) return;

            const ctx = window.projectManager?.folderContext;
            if (!ctx || !ctx.active) {
                chip.style.display = 'none';
                chip.innerHTML = '';
                return;
            }

            chip.innerHTML = `
                <div class="mf-start-folder-chip-main">
                    <span class="mf-start-folder-chip-label">Selected folder</span>
                    <code class="mf-start-folder-chip-path" title="${escHtml(ctx.dir)}">${escHtml(ctx.dir)}</code>
                </div>
                <div class="mf-start-folder-chip-hint">Choose a template on the left to add metadata to this folder.</div>
                <button type="button" class="mf-text-link mf-text-link-quiet" id="mfStartFolderClearBtn">Clear</button>
            `;
            chip.style.display = 'flex';
            document.getElementById('mfStartFolderClearBtn')?.addEventListener('click', () => {
                window.projectManager?.clearFolderContext?.();
            });
        },

        /** Shows the dedicated Reuse Mode panel on the start screen for "New derived / reuse project". */
        renderDerivedChip() {
            if (typeof document === 'undefined') return;
            const chip = document.getElementById('mfStartDerivedChip');
            const defaultView = document.getElementById('mfStartDefaultView');
            if (!chip) return;

            const ctx = window.projectManager?.derivedSourceContext;
            if (!ctx || !ctx.active || !ctx.resolved) {
                chip.classList.remove('mf-start-reuse-panel');
                chip.style.display = 'none';
                chip.innerHTML = '';
                if (defaultView) defaultView.style.display = '';
                return;
            }

            if (defaultView) defaultView.style.display = 'none';

            const projName = ctx.resolved.projectName || ctx.resolved.uuid || 'Project';
            const sameTplBtnLabel = ctx.templateName
                ? `Use same template ("${ctx.templateName}")`
                : 'Use same template as source project';

            let fieldCount = null;
            if (window.projectFieldImporter?.buildDraftTemplateFromProject) {
                try {
                    const preview = window.projectFieldImporter.buildDraftTemplateFromProject(ctx.resolved, {
                        templateName: ctx.templateName,
                        tplRef: ctx.tplRef
                    });
                    fieldCount = preview.fieldEntries ? preview.fieldEntries.length : null;
                } catch (_) {}
            } else if (window.projectFieldImporter?.extractSourceFields) {
                try {
                    fieldCount = window.projectFieldImporter.extractSourceFields(ctx.resolved.metadata).totalSourceFields;
                } catch (_) {}
            }

            const metaParts = [];
            if (typeof fieldCount === 'number' && fieldCount > 0) {
                metaParts.push(`${fieldCount} field${fieldCount === 1 ? '' : 's'}`);
            }
            if (ctx.templateName) {
                metaParts.push(`Template: ${ctx.templateName}`);
            }

            chip.classList.add('mf-start-reuse-panel');
            chip.innerHTML = `
                <div class="mf-reuse-header">
                    <div class="mf-reuse-header-left">
                        <span class="mf-reuse-badge">Reuse mode</span>
                        <strong class="mf-start-derived-name" title="${escHtml(ctx.resolved.projectDir || projName)}">${escHtml(projName)}</strong>
                        ${metaParts.length > 0 ? `<div class="mf-reuse-meta">${escHtml(metaParts.join(' · '))}</div>` : ''}
                    </div>
                    <button type="button" class="mf-text-link mf-text-link-quiet" id="mfStartDerivedClearBtn">Cancel</button>
                </div>

                <div class="mf-reuse-section">
                    <div class="mf-reuse-section-title">Map into an existing template</div>
                    <div class="mf-reuse-section-hint">Select a template on the left to transfer matching fields and link <code>derived_from</code>.</div>
                    ${ctx.tplRef ? `
                        <div class="mf-reuse-section-actions">
                            <button type="button" class="btn btn-secondary btn-small" id="mfStartUseSameTplBtn">${escHtml(sameTplBtnLabel)}</button>
                        </div>
                    ` : ''}
                </div>

                <div class="mf-reuse-divider"><span>or</span></div>

                <div class="mf-reuse-section">
                    <div class="mf-reuse-section-title">Reuse all project fields</div>
                    <div class="mf-reuse-section-hint">Load all fields and values from this project, with the option to save as a new template.</div>
                    <div class="mf-reuse-section-actions">
                        <button type="button" class="btn btn-small mf-reuse-all-btn" id="mfStartReuseAllFieldsBtn">Reuse</button>
                    </div>
                </div>
            `;
            chip.style.display = 'flex';

            document.getElementById('mfStartUseSameTplBtn')?.addEventListener('click', async () => {
                const tplRes = await window.projectResolver?.resolveAndOpenTemplateForProject?.(ctx.resolved);
                if (!tplRes || !tplRes.success) {
                    this._notify(tplRes?.message || 'Original template could not be found. Pick any template on the left instead.', 'error');
                }
            });
            document.getElementById('mfStartReuseAllFieldsBtn')?.addEventListener('click', () => {
                if (window.projectFieldImporter?.openReuseAllFieldsModal) {
                    window.projectFieldImporter.openReuseAllFieldsModal(ctx.resolved, {
                        templateName: ctx.templateName,
                        tplRef: ctx.tplRef
                    });
                } else {
                    this._notify('Project field importer is not available.', 'error');
                }
            });
            document.getElementById('mfStartDerivedClearBtn')?.addEventListener('click', () => {
                window.projectManager?.clearDerivedSourceContext?.();
            });
        }
    };

    return startScreen;
}));
