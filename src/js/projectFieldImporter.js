/**
 * MetaFold Project Field Importer
 *
 * Scans/selects an existing MetaFold project while a template is open, performs exact
 * case-sensitive key matching between source project metadata and the open template,
 * previews matches in a confirmation modal (with an explicit opt-in checkbox for
 * `derived_from` lineage linking — unchecked by default), applies values cleanly,
 * highlights imported rows, and provides 1-click Undo.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.projectFieldImporter = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const NON_TRANSFERABLE_KEYS = new Set([
        'id_anchor',
        'derived_from',
        'related_to',
        'notes_markdown',
        'hypothesis_or_goal',
        'Detailed Metadata',
        'Detailed metadata format'
    ]);

    const NON_TRANSFERABLE_TYPES = new Set([
        'id_anchor',
        'derived_from',
        'related_to',
        'group'
    ]);

    function getSchemaHelper() {
        if (typeof window !== 'undefined' && window.metafoldSchema) {
            return window.metafoldSchema;
        }
        if (typeof require === 'function') {
            try {
                return require('./shared/schemaVersion.js');
            } catch (_) {}
        }
        return null;
    }

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function isReservedKey(key) {
        if (!key || typeof key !== 'string') return true;
        if (NON_TRANSFERABLE_KEYS.has(key)) return true;
        const schema = getSchemaHelper();
        if (schema && typeof schema.isReservedProjectKey === 'function') {
            return schema.isReservedProjectKey(key);
        }
        return key.startsWith('System.') || key.startsWith('_');
    }

    function isEmptyValue(val) {
        if (val === null || val === undefined) return true;
        if (typeof val === 'string') return val.trim() === '';
        if (Array.isArray(val)) return val.length === 0;
        return false;
    }

    function normalizeValueForCompare(val) {
        if (val === null || val === undefined) return '';
        if (Array.isArray(val)) return JSON.stringify(val.map(String));
        if (typeof val === 'boolean') return val ? 'true' : 'false';
        return String(val).trim();
    }

    function formatValuePreview(val) {
        if (val === null || val === undefined || val === '') return '—';
        if (Array.isArray(val)) return val.length ? val.join(', ') : '—';
        if (typeof val === 'boolean') return val ? 'Yes (true)' : 'No (false)';
        const str = String(val);
        return str.length > 64 ? `${str.slice(0, 61)}...` : str;
    }

    function createSafeId(str) {
        return String(str ?? '').replace(/[^a-zA-Z0-9-_]/g, '_');
    }

    /**
     * Extract transferable fields from an existing project's metadata JSON.
     * Supports flat fields, `{ value, type, label }` field objects, grouped nested objects,
     * and legacy `metadata` / `extra_fields` envelopes.
     *
     * @param {Object} sourceMetadata
     * @returns {{ byGroupAndKey: Map<string, Object>, byExactKey: Map<string, Array<Object>>, totalSourceFields: number }}
     */
    function extractSourceFields(sourceMetadata) {
        const byGroupAndKey = new Map();
        const byExactKey = new Map();
        let totalSourceFields = 0;

        if (!sourceMetadata || typeof sourceMetadata !== 'object') {
            return { byGroupAndKey, byExactKey, totalSourceFields };
        }

        const recordEntry = (key, value, type, groupPath) => {
            if (!key || isReservedKey(key)) return;
            if (type && NON_TRANSFERABLE_TYPES.has(String(type).toLowerCase())) return;
            if (isEmptyValue(value)) return;

            totalSourceFields++;
            const entry = { key, value, type: type || null, groupPath: groupPath || null };

            if (groupPath) {
                const gk = `${groupPath}.${key}`;
                if (!byGroupAndKey.has(gk)) {
                    byGroupAndKey.set(gk, entry);
                }
            }

            if (!byExactKey.has(key)) {
                byExactKey.set(key, []);
            }
            byExactKey.get(key).push(entry);
        };

        const walk = (obj, groupPath = '') => {
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;

            for (const [key, val] of Object.entries(obj)) {
                if (key === 'metadata' || key === 'extra_fields') {
                    if (val && typeof val === 'object' && !Array.isArray(val)) {
                        walk(val, groupPath);
                    }
                    continue;
                }

                if (isReservedKey(key)) continue;

                if (val && typeof val === 'object' && !Array.isArray(val)) {
                    if (Object.prototype.hasOwnProperty.call(val, 'value') || Object.prototype.hasOwnProperty.call(val, 'type')) {
                        const fieldType = val.type ? String(val.type).toLowerCase() : null;
                        if (fieldType === 'group') continue;
                        recordEntry(key, val.value, fieldType, groupPath || null);
                    } else {
                        // Nested group container
                        const nextGroup = groupPath ? `${groupPath}.${key}` : key;
                        walk(val, nextGroup);
                    }
                } else {
                    recordEntry(key, val, null, groupPath || null);
                }
            }
        };

        walk(sourceMetadata);
        return { byGroupAndKey, byExactKey, totalSourceFields };
    }

    /**
     * Extract ordered target field descriptors from a MetaFold template.
     * Tracks enclosing group headers so group-exact matching works accurately.
     *
     * @param {Object} template
     * @returns {Array<Object>}
     */
    function extractTemplateFields(template) {
        const meta = template?.metadata;
        if (!meta || typeof meta !== 'object') return [];

        let fieldsObj;
        let fieldOrder;

        if (meta.fields && Array.isArray(meta.fieldOrder)) {
            fieldsObj = meta.fields;
            fieldOrder = meta.fieldOrder;
        } else if (Array.isArray(meta.fieldOrder)) {
            fieldsObj = { ...meta };
            delete fieldsObj.fieldOrder;
            fieldOrder = meta.fieldOrder;
        } else {
            fieldsObj = meta;
            fieldOrder = Object.keys(meta);
        }

        const result = [];
        let currentGroup = null;

        for (const fieldKey of fieldOrder) {
            const info = fieldsObj[fieldKey];
            if (!info || typeof info !== 'object') continue;
            if (fieldKey === 'Detailed Metadata' || info.label === 'Detailed Metadata' ||
                fieldKey === 'Detailed metadata format' || info.label === 'Detailed metadata format') {
                continue;
            }
            const fieldType = String(info.type || 'text').toLowerCase();
            if (fieldType === 'group') {
                currentGroup = fieldKey;
                continue;
            }
            result.push({
                fieldKey,
                label: info.label || fieldKey,
                type: fieldType,
                groupName: currentGroup,
                options: Array.isArray(info.options) ? info.options : [],
                defaultValue: info.value !== undefined ? info.value : ''
            });
        }

        return result;
    }

    /**
     * Validate & coerce a source value for a target template field type.
     */
    function validateAndCoerceValue(rawValue, targetField) {
        const type = targetField.type;
        const warnings = [];

        if (type === 'number') {
            if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
                return { compatible: true, value: rawValue, warnings };
            }
            const normalized = String(rawValue).trim().replace(',', '.');
            const num = Number(normalized);
            if (normalized === '' || !Number.isFinite(num)) {
                return { compatible: false, value: rawValue, warnings: ['Not a valid number'] };
            }
            return { compatible: true, value: num, warnings };
        }

        if (type === 'checkbox') {
            if (typeof rawValue === 'boolean') {
                return { compatible: true, value: rawValue, warnings };
            }
            const s = String(rawValue).trim().toLowerCase();
            if (s === 'true' || s === 'yes' || s === '1') {
                return { compatible: true, value: true, warnings };
            }
            if (s === 'false' || s === 'no' || s === '0') {
                return { compatible: true, value: false, warnings };
            }
            return { compatible: false, value: rawValue, warnings: ['Cannot coerce to Yes/No'] };
        }

        if (type === 'dropdown' || type === 'select') {
            const strVal = Array.isArray(rawValue) ? String(rawValue[0] ?? '') : String(rawValue);
            const opts = targetField.options || [];
            if (opts.length > 0 && !opts.map(String).includes(strVal)) {
                return { compatible: false, value: strVal, warnings: ['Value not in dropdown options'] };
            }
            return { compatible: true, value: strVal, warnings };
        }

        if (type === 'multicheckbox') {
            let arr = [];
            if (Array.isArray(rawValue)) {
                arr = rawValue.map(v => String(v).trim()).filter(Boolean);
            } else if (typeof rawValue === 'string') {
                arr = rawValue.split(',').map(s => s.trim()).filter(Boolean);
            }
            const opts = (targetField.options || []).map(String);
            if (opts.length === 0) {
                return { compatible: arr.length > 0, value: arr, warnings };
            }
            const valid = arr.filter(v => opts.includes(v));
            const dropped = arr.filter(v => !opts.includes(v));
            if (valid.length === 0) {
                return { compatible: false, value: arr, warnings: ['No matching multicheckbox options'] };
            }
            if (dropped.length > 0) {
                warnings.push(`Ignored unknown option(s): ${dropped.join(', ')}`);
            }
            return { compatible: true, value: valid, warnings };
        }

        if (type === 'date') {
            const str = String(rawValue).trim();
            const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
            if (!isoMatch) {
                return { compatible: false, value: str, warnings: ['Invalid date format (expected YYYY-MM-DD)'] };
            }
            warnings.push('Date from source project');
            return { compatible: true, value: isoMatch[1], warnings, isDateField: true };
        }

        if (type === 'rating') {
            const num = parseInt(rawValue, 10);
            if (!Number.isFinite(num) || num < 0 || num > 5) {
                return { compatible: false, value: rawValue, warnings: ['Rating must be 0–5'] };
            }
            return { compatible: true, value: num, warnings };
        }

        if (type === 'tags') {
            let arr = [];
            if (Array.isArray(rawValue)) {
                arr = rawValue.map(v => (v && typeof v === 'object' ? (v.id || v.name || '') : String(v))).map(s => s.trim()).filter(Boolean);
            } else if (typeof rawValue === 'string') {
                arr = rawValue.split(',').map(s => s.trim()).filter(Boolean);
            }
            return { compatible: arr.length > 0, value: arr, warnings };
        }

        // text, textarea, url, email, etc.
        if (Array.isArray(rawValue)) {
            return { compatible: true, value: rawValue.join(', '), warnings };
        }
        if (typeof rawValue === 'object') {
            return { compatible: false, value: JSON.stringify(rawValue), warnings: ['Complex object cannot map to scalar field'] };
        }
        return { compatible: true, value: String(rawValue), warnings };
    }

    /**
     * Match source project fields to target template fields using exact case-sensitive keys.
     *
     * @param {Object} sourceMetadata
     * @param {Object} template
     * @param {Object} [currentFormValues={}]
     * @param {Object} [options={}]
     * @param {boolean} [options.preferSourceValues=false] - Pre-select compatible matches even when template defaults occupy the field
     * @returns {{ matches: Array<Object>, derivedFromFieldKey: string|null, totalSourceFields: number, matchedCount: number, compatibleCount: number }}
     */
    function computeFieldMatches(sourceMetadata, template, currentFormValues = {}, options = {}) {
        const preferSourceValues = Boolean(options.preferSourceValues);
        const { byGroupAndKey, byExactKey, totalSourceFields } = extractSourceFields(sourceMetadata);
        const templateFields = extractTemplateFields(template);

        const matches = [];
        let derivedFromFieldKey = null;

        for (const tf of templateFields) {
            if (tf.type === 'derived_from' || tf.fieldKey === 'derived_from') {
                if (!derivedFromFieldKey) derivedFromFieldKey = tf.fieldKey;
                continue;
            }
            if (isReservedKey(tf.fieldKey) || NON_TRANSFERABLE_TYPES.has(tf.type)) {
                continue;
            }

            let sourceHit = null;
            let matchStrategy = null;
            const extraWarnings = [];

            // Priority 1: Exact Group + Key match
            if (tf.groupName) {
                const gk = `${tf.groupName}.${tf.fieldKey}`;
                if (byGroupAndKey.has(gk)) {
                    sourceHit = byGroupAndKey.get(gk);
                    matchStrategy = 'group_exact';
                }
            }

            // Priority 2: Word-exact key match (case-sensitive)
            if (!sourceHit && byExactKey.has(tf.fieldKey)) {
                const list = byExactKey.get(tf.fieldKey);
                sourceHit = list[0];
                matchStrategy = 'key_exact';
                if (list.length > 1) {
                    const distinct = new Set(list.map(item => normalizeValueForCompare(item.value)));
                    if (distinct.size > 1) {
                        extraWarnings.push('Multiple values found across groups; using first match');
                    }
                }
            }

            if (!sourceHit) continue;

            const coerced = validateAndCoerceValue(sourceHit.value, tf);
            const allWarnings = [...extraWarnings, ...(coerced.warnings || [])];

            const hasCurrentProp = Object.prototype.hasOwnProperty.call(currentFormValues, tf.fieldKey);
            const currentValue = hasCurrentProp ? currentFormValues[tf.fieldKey] : tf.defaultValue;

            const normCurr = normalizeValueForCompare(currentValue);
            const normDefault = normalizeValueForCompare(tf.defaultValue);
            const normNew = normalizeValueForCompare(coerced.value);

            const unchanged = coerced.compatible && normCurr !== '' && normCurr === normNew;
            const alreadyFilled = normCurr !== '' && normCurr !== normDefault && normCurr !== normNew;
            const selected = preferSourceValues
                ? Boolean(coerced.compatible && !unchanged)
                : Boolean(coerced.compatible && !unchanged && !alreadyFilled);

            matches.push({
                fieldKey: tf.fieldKey,
                label: tf.label,
                type: tf.type,
                groupName: tf.groupName,
                matchStrategy,
                currentValue,
                newValue: coerced.value,
                compatible: coerced.compatible,
                isDateField: Boolean(coerced.isDateField),
                unchanged,
                alreadyFilled,
                selected,
                warnings: allWarnings
            });
        }

        return {
            matches,
            derivedFromFieldKey,
            totalSourceFields,
            matchedCount: matches.length,
            compatibleCount: matches.filter(m => m.compatible).length
        };
    }

    const projectFieldImporter = {
        _lastUndoSnapshot: null,
        _escHandler: null,

        extractSourceFields,
        extractTemplateFields,
        computeFieldMatches,

        /**
         * Read current field values directly from the rendered experimentForm DOM.
         * @param {Object} template
         * @returns {Object}
         */
        readCurrentFormValues(template) {
            const values = {};
            const ef = typeof window !== 'undefined' ? window.experimentForm : null;
            const fields = extractTemplateFields(template);

            for (const tf of fields) {
                const safeId = 'field_' + (ef?.createSafeId ? ef.createSafeId(tf.fieldKey) : createSafeId(tf.fieldKey));
                if (typeof document === 'undefined') continue;

                if (tf.type === 'multicheckbox') {
                    values[tf.fieldKey] = ef?.getMultiCheckboxValues
                        ? ef.getMultiCheckboxValues(tf.fieldKey)
                        : [];
                    continue;
                }
                if (tf.type === 'tags' || tf.type === 'derived_from' || tf.type === 'related_to') {
                    values[tf.fieldKey] = ef?.getTagValues
                        ? ef.getTagValues(safeId)
                        : [];
                    continue;
                }

                const el = document.getElementById(safeId);
                if (!el) continue;

                if (tf.type === 'rating' || el.classList.contains('rating-container')) {
                    values[tf.fieldKey] = parseInt(el.getAttribute('data-value'), 10) || 0;
                } else if (el.type === 'checkbox') {
                    values[tf.fieldKey] = Boolean(el.checked);
                } else {
                    values[tf.fieldKey] = el.value;
                }
            }

            return values;
        },

        _captureSnapshot(template, matchesToApply, derivedFromFieldKey, derivedFromUuidToAdd) {
            const currentValues = this.readCurrentFormValues(template);
            const fields = {};
            for (const m of matchesToApply) {
                fields[m.fieldKey] = {
                    type: m.type,
                    value: currentValues[m.fieldKey] !== undefined ? currentValues[m.fieldKey] : m.currentValue
                };
            }
            return {
                templateUuid: template?.uuid || template?.id || null,
                fields,
                derivedFromFieldKey: derivedFromFieldKey || null,
                addedDerivedFromUuid: derivedFromUuidToAdd || null
            };
        },

        _writeFieldValueToDom(fieldKey, fieldType, value) {
            if (typeof document === 'undefined') return false;
            const ef = window.experimentForm;
            const safeId = 'field_' + (ef?.createSafeId ? ef.createSafeId(fieldKey) : createSafeId(fieldKey));
            const el = document.getElementById(safeId);
            if (!el) return false;

            if (fieldType === 'multicheckbox' || el.classList.contains('multicheckbox-group')) {
                const strArr = (Array.isArray(value) ? value : [value]).map(String);
                el.querySelectorAll('.mc-item').forEach(cb => {
                    const optVal = cb.getAttribute('data-option') ?? cb.value;
                    const isSel = strArr.includes(String(optVal));
                    cb.checked = isSel;
                    const pill = cb.closest('.multicheckbox-pill');
                    if (pill) pill.classList.toggle('selected', isSel);
                });
                ef?.saveFieldValue?.(fieldKey, Array.isArray(value) ? value : strArr);
            } else if (fieldType === 'tags' || el.classList.contains('tags-form-container')) {
                const pillsRow = el.querySelector('.tags-pills-row');
                if (pillsRow) pillsRow.innerHTML = '';
                const arr = Array.isArray(value)
                    ? value
                    : (typeof value === 'string' && value.trim() ? value.split(',').map(s => s.trim()) : []);
                arr.forEach(item => {
                    if (item && ef?.addTagToField) {
                        ef.addTagToField(safeId, fieldKey, item);
                    }
                });
                ef?.saveFieldValue?.(fieldKey, arr);
            } else if (fieldType === 'rating' || el.classList.contains('rating-container')) {
                const numVal = Math.max(0, Math.min(5, parseInt(value, 10) || 0));
                el.setAttribute('data-value', numVal);
                el.querySelectorAll('.star-icon').forEach(s => {
                    const sVal = parseInt(s.getAttribute('data-value'), 10);
                    const filled = sVal <= numVal;
                    s.setAttribute('fill', filled ? '#a855f7' : 'none');
                    s.setAttribute('stroke', filled ? '#a855f7' : '#9ca3af');
                });
                ef?.saveFieldValue?.(fieldKey, numVal);
            } else if (el.type === 'checkbox') {
                el.checked = Boolean(value);
                ef?.saveFieldValue?.(fieldKey, el.checked);
                el.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                el.value = (value !== undefined && value !== null) ? String(value) : '';
                if (fieldType === 'number' && ef?.clampNumberToLimits) {
                    ef.clampNumberToLimits(el);
                }
                ef?.saveFieldValue?.(fieldKey, el.value);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }

            // Highlight table row briefly
            const row = el.closest('tr');
            if (row) {
                row.classList.remove('mf-field-imported');
                void row.offsetWidth; // trigger reflow for repeat animations
                row.classList.add('mf-field-imported');
                setTimeout(() => row.classList.remove('mf-field-imported'), 3600);
            }

            return true;
        },

        /**
         * Apply confirmed field matches (and optional derived_from link) to the open form.
         */
        applyMatches(resolvedProject, selectedMatches, options = {}) {
            if (typeof window === 'undefined') return { appliedCount: 0, linkedDerivedFrom: false };
            const template = window.templateManager?.currentTemplate;
            if (!template) return { appliedCount: 0, linkedDerivedFrom: false };

            const linkDerivedFrom = Boolean(options.linkDerivedFrom && options.derivedFromFieldKey && resolvedProject?.uuid);
            const ef = window.experimentForm;

            let derivedAlreadyPresent = false;
            if (linkDerivedFrom && ef?.getTagValues) {
                const derivedId = 'field_' + (ef.createSafeId ? ef.createSafeId(options.derivedFromFieldKey) : createSafeId(options.derivedFromFieldKey));
                const existing = ef.getTagValues(derivedId) || [];
                derivedAlreadyPresent = existing.some(item => {
                    const id = (item && typeof item === 'object') ? (item.id || item.name) : item;
                    return String(id || '').toLowerCase() === resolvedProject.uuid.toLowerCase();
                });
            }

            const addedUuid = (linkDerivedFrom && !derivedAlreadyPresent) ? resolvedProject.uuid : null;
            this._lastUndoSnapshot = this._captureSnapshot(template, selectedMatches, options.derivedFromFieldKey, addedUuid);

            let appliedCount = 0;
            for (const m of selectedMatches) {
                if (this._writeFieldValueToDom(m.fieldKey, m.type, m.newValue)) {
                    appliedCount++;
                }
            }

            let linkedDerivedFrom = false;
            if (linkDerivedFrom) {
                const derivedId = 'field_' + (ef?.createSafeId ? ef.createSafeId(options.derivedFromFieldKey) : createSafeId(options.derivedFromFieldKey));
                if (!derivedAlreadyPresent && ef?.addTagToField) {
                    ef.addTagToField(derivedId, options.derivedFromFieldKey, resolvedProject.uuid, null, {
                        id: resolvedProject.uuid,
                        name: resolvedProject.projectName || resolvedProject.uuid,
                        type: 'project'
                    });
                }
                const derivedEl = document.getElementById(derivedId);
                const row = derivedEl?.closest('tr');
                if (row) {
                    row.classList.remove('mf-field-imported');
                    void row.offsetWidth;
                    row.classList.add('mf-field-imported');
                    setTimeout(() => row.classList.remove('mf-field-imported'), 3600);
                }
                linkedDerivedFrom = true;
            }

            if (ef?.updateFilenamePreview) {
                ef.updateFilenamePreview();
            }

            this.renderBanner({
                projectName: resolvedProject?.projectName || 'Project',
                appliedCount,
                linkedDerivedFrom
            });

            return { appliedCount, linkedDerivedFrom };
        },

        renderBanner({ projectName, appliedCount, linkedDerivedFrom }) {
            if (typeof document === 'undefined') return;
            const banner = document.getElementById('mfProjectImportBanner');
            if (!banner) return;

            const parts = [];
            if (appliedCount > 0) {
                parts.push(`<strong>${appliedCount}</strong> field${appliedCount === 1 ? '' : 's'} imported`);
            }
            if (linkedDerivedFrom) {
                parts.push('linked in <code>derived_from</code>');
            }
            const summaryText = parts.length > 0 ? parts.join(' &amp; ') : 'No changes applied';

            banner.innerHTML = `
                <div class="mf-import-banner-content">
                    <span>📥 ${summaryText} from <strong>${escHtml(projectName)}</strong></span>
                    <div class="mf-import-banner-actions">
                        ${this._lastUndoSnapshot ? '<button type="button" class="btn btn-secondary btn-small" id="mfImportUndoBtn">↩️ Undo</button>' : ''}
                        <button type="button" class="mf-import-banner-close" id="mfImportDismissBtn" title="Dismiss">&times;</button>
                    </div>
                </div>
            `;
            banner.style.display = 'block';

            document.getElementById('mfImportUndoBtn')?.addEventListener('click', () => this.undoLastImport());
            document.getElementById('mfImportDismissBtn')?.addEventListener('click', () => this.clearBanner(false));
        },

        clearBanner(clearUndo = true) {
            if (clearUndo) {
                this._lastUndoSnapshot = null;
            }
            if (typeof document === 'undefined') return;
            const banner = document.getElementById('mfProjectImportBanner');
            if (banner) {
                banner.style.display = 'none';
                banner.innerHTML = '';
            }
        },

        undoLastImport() {
            const snap = this._lastUndoSnapshot;
            if (!snap || typeof window === 'undefined') return false;

            const currentTpl = window.templateManager?.currentTemplate;
            const currentKey = currentTpl?.uuid || currentTpl?.id || null;
            if (snap.templateUuid && currentKey && snap.templateUuid !== currentKey) {
                this.clearBanner(true);
                return false;
            }

            for (const [fieldKey, info] of Object.entries(snap.fields || {})) {
                this._writeFieldValueToDom(fieldKey, info.type, info.value);
            }

            if (snap.addedDerivedFromUuid && snap.derivedFromFieldKey && window.experimentForm?.removeTagFromField) {
                const ef = window.experimentForm;
                const derivedId = 'field_' + (ef.createSafeId ? ef.createSafeId(snap.derivedFromFieldKey) : createSafeId(snap.derivedFromFieldKey));
                ef.removeTagFromField(derivedId, snap.derivedFromFieldKey, snap.addedDerivedFromUuid);
            }

            if (window.experimentForm?.updateFilenamePreview) {
                window.experimentForm.updateFilenamePreview();
            }

            this.clearBanner(true);
            window.app?.showSuccess?.('Reverted imported project fields.');
            return true;
        },

        closeModal() {
            if (typeof document === 'undefined') return;
            if (this._escHandler) {
                document.removeEventListener('keydown', this._escHandler);
                this._escHandler = null;
            }
            const existing = document.getElementById('mfProjectImportModal');
            if (existing) existing.remove();
        },

        /**
         * Add a canonical `derived_from` field to the currently open template & re-render the form
         * while preserving any values already entered. The user can later persist it via the normal
         * Save Template action in the bottom bar.
         * @returns {string|null} The field key (`derived_from`) if available/added, otherwise null
         */
        addDerivedFromFieldToOpenTemplate() {
            if (typeof window === 'undefined') return null;
            const template = window.templateManager?.currentTemplate;
            if (!template || template.isLoadedProject) return null;

            const existingField = extractTemplateFields(template).find(
                tf => tf.type === 'derived_from' || tf.fieldKey === 'derived_from'
            );
            if (existingField) {
                return existingField.fieldKey;
            }

            const preservedValues = this.readCurrentFormValues(template);
            const preservedFieldMeta = extractTemplateFields(template);

            if (!template.metadata || typeof template.metadata !== 'object') {
                template.metadata = { fields: {}, fieldOrder: [] };
            }

            const fieldDef = {
                type: 'derived_from',
                label: 'Derived From (IDs)',
                description: 'Link this experiment to previous IDs (e.g. Parent Sample, Protocol).',
                value: '',
                defaultValue: ''
            };

            if (template.metadata.fields && typeof template.metadata.fields === 'object') {
                template.metadata.fields.derived_from = fieldDef;
                if (Array.isArray(template.metadata.fieldOrder) && !template.metadata.fieldOrder.includes('derived_from')) {
                    template.metadata.fieldOrder.push('derived_from');
                }
            } else {
                template.metadata.derived_from = fieldDef;
                if (Array.isArray(template.metadata.fieldOrder) && !template.metadata.fieldOrder.includes('derived_from')) {
                    template.metadata.fieldOrder.push('derived_from');
                }
            }

            if (window.experimentForm?.render) {
                window.experimentForm.render(template.metadata);
                for (const tf of preservedFieldMeta) {
                    if (Object.prototype.hasOwnProperty.call(preservedValues, tf.fieldKey)) {
                        const val = preservedValues[tf.fieldKey];
                        if (!isEmptyValue(val)) {
                            this._writeFieldValueToDom(tf.fieldKey, tf.type, val);
                        }
                    }
                }
            }

            return 'derived_from';
        },

        /**
         * Open the confirmation/preview modal for transferring matching fields from a scanned project.
         * @param {Object} resolvedProject - Result from projectResolver.findProjectByUuid()
         * @param {Object} [options={}]
         * @param {boolean} [options.preferSourceValues=false]
         * @param {boolean} [options.defaultLinkDerivedFrom=false]
         * @param {boolean} [options.allowAddDerivedFrom=true]
         * @param {string} [options.modalTitle]
         */
        openImportModalForProject(resolvedProject, options = {}) {
            if (typeof window === 'undefined' || typeof document === 'undefined') return;

            const template = window.templateManager?.currentTemplate;
            if (!template || template.isLoadedProject) {
                window.app?.showError?.('Please open a template first before importing fields from a project.');
                return;
            }

            if (!resolvedProject || !resolvedProject.found) {
                window.app?.showError?.('Scanned project could not be resolved.');
                return;
            }

            this.closeModal();

            const currentValues = this.readCurrentFormValues(template);
            const analysis = computeFieldMatches(resolvedProject.metadata, template, currentValues, {
                preferSourceValues: Boolean(options.preferSourceValues)
            });
            const { matches, derivedFromFieldKey } = analysis;
            const modalTitle = options.modalTitle || '📥 Import Fields from Scanned Project';

            const overlay = document.createElement('div');
            overlay.id = 'mfProjectImportModal';
            overlay.className = 'mf-qr-modal-overlay';

            const sourceBadge = resolvedProject.source === 'disk'
                ? '<span class="mf-import-source-badge disk">Live Disk JSON</span>'
                : '<span class="mf-import-source-badge index">User Index Cache</span>';

            const rowsHtml = matches.map((m, idx) => {
                const statusBadge = !m.compatible
                    ? `<span class="mf-import-badge incompatible" title="${escHtml(m.warnings.join('; '))}">Incompatible</span>`
                    : m.unchanged
                        ? '<span class="mf-import-badge unchanged">Same</span>'
                        : m.alreadyFilled
                            ? `<span class="mf-import-badge overwrite" title="Replaces the current non-empty value">${m.isDateField ? 'Replace (Date)' : 'Replace'}</span>`
                            : m.isDateField
                                ? '<span class="mf-import-badge date">Fill (Date)</span>'
                                : '<span class="mf-import-badge new">Fill</span>';

                const warnHtml = m.warnings.length > 0 && !m.isDateField
                    ? `<div class="mf-import-row-warn">${escHtml(m.warnings.join(' · '))}</div>`
                    : '';

                const groupBadge = m.groupName
                    ? `<span class="mf-import-group-tag">${escHtml(m.groupName)}</span>`
                    : '';

                const currEmpty = isEmptyValue(m.currentValue);
                const currHtml = currEmpty
                    ? '<span class="mf-import-empty-val">(empty)</span>'
                    : `<span class="mf-import-curr">${escHtml(formatValuePreview(m.currentValue))}</span>`;

                const newValClass = (!m.compatible || m.unchanged) ? 'mf-import-curr' : 'mf-import-new';

                return `
                    <tr class="${m.compatible ? '' : 'is-incompatible'}">
                        <td style="text-align:center; width:34px;">
                            <input type="checkbox" class="mf-import-cb" data-match-idx="${idx}"
                                ${m.selected ? 'checked' : ''} ${m.compatible ? '' : 'disabled'}>
                        </td>
                        <td>
                            <div class="mf-import-field-name">${escHtml(m.fieldKey)} ${groupBadge}</div>
                            ${warnHtml}
                        </td>
                        <td class="mf-import-val-cell">${currHtml}</td>
                        <td class="mf-import-val-cell">
                            <span class="${newValClass}">${escHtml(formatValuePreview(m.newValue))}</span>
                        </td>
                        <td>${statusBadge}</td>
                    </tr>
                `;
            }).join('');

            const tableSection = matches.length > 0
                ? `
                    <div class="mf-import-toolbar">
                        <span style="font-size: 0.82rem; color: #9ca3af;">
                            Found <strong>${matches.length}</strong> exact key match${matches.length === 1 ? '' : 'es'}
                        </span>
                        <div class="mf-import-select-links">
                            <button type="button" id="mfImportSelectEmptyBtn" class="mf-link-btn">Select Empty Only</button>
                            <button type="button" id="mfImportSelectAllBtn" class="mf-link-btn">Select All Compatible</button>
                            <button type="button" id="mfImportSelectNoneBtn" class="mf-link-btn">None</button>
                        </div>
                    </div>
                    <div class="mf-import-table-wrap">
                        <table class="mf-import-table">
                            <thead>
                                <tr>
                                    <th></th>
                                    <th>Field</th>
                                    <th>Current</th>
                                    <th>New Value</th>
                                    <th>Action</th>
                                </tr>
                            </thead>
                            <tbody>${rowsHtml}</tbody>
                        </table>
                    </div>
                `
                : `
                    <div class="mf-import-empty-msg">
                        No exact matching metadata keys were found between <strong>${escHtml(resolvedProject.projectName)}</strong> and template <strong>${escHtml(template.name)}</strong>.
                    </div>
                `;

            const defaultLinkDerivedFrom = Boolean(options.defaultLinkDerivedFrom);
            const allowAddDerivedFrom = options.allowAddDerivedFrom !== false;
            const lineageHintText = defaultLinkDerivedFrom
                ? 'Checked by default for derived projects. Uncheck if you only want to copy values without linking lineage.'
                : 'Leave unchecked if you are only copying recurring standard parameters. Check this if the new project derives causally from the scanned project.';

            const lineageBox = derivedFromFieldKey
                ? `
                    <label class="mf-import-lineage-box">
                        <input type="checkbox" id="mfImportLinkDerivedFrom" ${defaultLinkDerivedFrom ? 'checked' : ''}>
                        <div>
                            <div class="mf-import-lineage-title">
                                🔗 Also link <strong>${escHtml(resolvedProject.projectName)}</strong> in <code>${escHtml(derivedFromFieldKey)}</code>
                            </div>
                            <div class="mf-import-lineage-hint">
                                ${lineageHintText}
                            </div>
                        </div>
                    </label>
                `
                : (allowAddDerivedFrom && resolvedProject?.uuid
                    ? `
                        <div class="mf-import-lineage-missing">
                            <div class="mf-import-lineage-missing-text">
                                <div class="mf-import-lineage-title">
                                    This template has no <code>derived_from</code> field yet
                                </div>
                                <div class="mf-import-lineage-hint">
                                    Add it to link <strong>${escHtml(resolvedProject.projectName)}</strong>. You can update the template afterwards using Save Template in the bottom bar.
                                </div>
                            </div>
                            <button type="button" id="mfImportAddDerivedFieldBtn" class="btn btn-secondary btn-small mf-import-add-derived-btn">
                                + Add derived_from
                            </button>
                        </div>
                    `
                    : '');

            overlay.innerHTML = `
                <div class="mf-qr-modal-card mf-import-modal-card" role="dialog" aria-modal="true" aria-label="Import Matching Project Fields">
                    <div class="mf-qr-modal-header">
                        <div>
                            <h3 style="margin: 0; font-size: 1.08rem;">${escHtml(modalTitle)}</h3>
                            <div class="mf-qr-modal-subtitle">
                                ${escHtml(resolvedProject.projectName)}
                                <span style="opacity:0.75; font-family:monospace; font-size:0.76rem;">(${escHtml((resolvedProject.uuid || '').slice(0, 8))})</span>
                                ${sourceBadge}
                            </div>
                        </div>
                        <button type="button" id="mfImportCloseBtn" class="mf-qr-close-btn" title="Close (Esc)">&times;</button>
                    </div>

                    ${tableSection}
                    ${lineageBox}

                    <div class="mf-qr-modal-footer">
                        <button type="button" id="mfImportCancelBtn" class="btn btn-secondary btn-small">Cancel (Esc)</button>
                        <button type="button" id="mfImportApplyBtn" class="btn btn-small" style="margin-left:auto;">
                            ✅ Apply Selected
                        </button>
                    </div>
                </div>
            `;

            document.body.appendChild(overlay);

            const checkboxes = Array.from(overlay.querySelectorAll('.mf-import-cb'));
            const derivedCb = document.getElementById('mfImportLinkDerivedFrom');
            const applyBtn = document.getElementById('mfImportApplyBtn');

            const updateApplyButton = () => {
                if (!applyBtn) return;
                const checkedCount = checkboxes.filter(cb => cb.checked).length;
                const linkChecked = Boolean(derivedCb?.checked);
                const totalActions = checkedCount + (linkChecked ? 1 : 0);
                applyBtn.disabled = totalActions === 0;
                if (checkedCount > 0 && linkChecked) {
                    applyBtn.textContent = `✅ Apply ${checkedCount} Field${checkedCount === 1 ? '' : 's'} + Link Lineage (Enter)`;
                } else if (checkedCount > 0) {
                    applyBtn.textContent = `✅ Apply ${checkedCount} Field${checkedCount === 1 ? '' : 's'} (Enter)`;
                } else if (linkChecked) {
                    applyBtn.textContent = '🔗 Link in derived_from (Enter)';
                } else {
                    applyBtn.textContent = '✅ Apply Selected';
                }
            };

            const confirmApply = () => {
                const chosen = checkboxes
                    .filter(cb => cb.checked)
                    .map(cb => matches[Number(cb.dataset.matchIdx)])
                    .filter(Boolean);
                const linkDerived = Boolean(derivedCb?.checked);
                if (chosen.length === 0 && !linkDerived) return;

                this.closeModal();
                this.applyMatches(resolvedProject, chosen, {
                    linkDerivedFrom: linkDerived,
                    derivedFromFieldKey
                });
            };

            checkboxes.forEach(cb => cb.addEventListener('change', updateApplyButton));
            derivedCb?.addEventListener('change', updateApplyButton);

            document.getElementById('mfImportAddDerivedFieldBtn')?.addEventListener('click', () => {
                const addedKey = this.addDerivedFromFieldToOpenTemplate();
                if (!addedKey) {
                    window.app?.showError?.('Could not add derived_from field to the current template.');
                    return;
                }
                window.app?.showSuccess?.('Added "derived_from" field to the form.');
                this.openImportModalForProject(resolvedProject, {
                    ...options,
                    defaultLinkDerivedFrom: true
                });
            });

            document.getElementById('mfImportSelectEmptyBtn')?.addEventListener('click', () => {
                checkboxes.forEach(cb => {
                    const m = matches[Number(cb.dataset.matchIdx)];
                    if (m && m.compatible) {
                        cb.checked = !m.alreadyFilled && !m.unchanged;
                    }
                });
                updateApplyButton();
            });
            document.getElementById('mfImportSelectAllBtn')?.addEventListener('click', () => {
                checkboxes.forEach(cb => {
                    const m = matches[Number(cb.dataset.matchIdx)];
                    if (m && m.compatible) cb.checked = true;
                });
                updateApplyButton();
            });
            document.getElementById('mfImportSelectNoneBtn')?.addEventListener('click', () => {
                checkboxes.forEach(cb => { cb.checked = false; });
                updateApplyButton();
            });

            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) this.closeModal();
            });
            document.getElementById('mfImportCloseBtn')?.addEventListener('click', () => this.closeModal());
            document.getElementById('mfImportCancelBtn')?.addEventListener('click', () => this.closeModal());
            applyBtn?.addEventListener('click', confirmApply);

            this._escHandler = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    this.closeModal();
                } else if (e.key === 'Enter') {
                    const activeId = document.activeElement?.id;
                    if (activeId !== 'mfImportCancelBtn' && activeId !== 'mfImportCloseBtn') {
                        if (!applyBtn?.disabled) {
                            e.preventDefault();
                            e.stopPropagation();
                            confirmApply();
                        }
                    }
                }
            };
            document.addEventListener('keydown', this._escHandler);

            updateApplyButton();
            applyBtn?.focus();
        }
    };

    return projectFieldImporter;
}));
