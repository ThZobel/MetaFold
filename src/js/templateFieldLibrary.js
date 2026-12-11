/**
 * MetaFold Template Field Library (Split-View Palette inside #templateModal)
 *
 * Lets users browse and search fields & groups from existing own and shared templates,
 * then copy pure field definitions (without stored values) into the currently open
 * Template Editor via 1-click (+) or Drag & Drop.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.templateFieldLibrary = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const TYPE_LABELS = {
        text: 'Text',
        number: 'Number',
        date: 'Date',
        textarea: 'Text Area',
        notes: 'Notes',
        markdown: 'Notes',
        dropdown: 'Dropdown',
        select: 'Dropdown',
        checkbox: 'Checkbox',
        multicheckbox: 'Multi-Checkbox',
        time: 'Time',
        url: 'URL',
        email: 'E-Mail',
        rating: 'Rating',
        tags: 'Tags',
        id_anchor: 'ID Anchor',
        derived_from: 'Derived From',
        related_to: 'Related To',
        group: 'Group'
    };

    const IGNORED_META_KEYS = new Set([
        'Detailed Metadata',
        'Detailed metadata format',
        'fieldOrder',
        'totalFields'
    ]);

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeKey(str) {
        return String(str ?? '').trim().toLowerCase();
    }

    function normalizeGroupKey(labelOrKey) {
        const clean = String(labelOrKey ?? '')
            .replace(/^group_/i, '')
            .replace(/_group$/i, '')
            .trim()
            .toLowerCase();
        return clean ? `group::${clean}` : '';
    }

    function buildTypeSummary(field) {
        const base = TYPE_LABELS[field.type] || field.type || 'Text';
        if ((field.type === 'dropdown' || field.type === 'multicheckbox') && Array.isArray(field.options) && field.options.length > 0) {
            return `${base} · ${field.options.length} option${field.options.length === 1 ? '' : 's'}`;
        }
        if (field.type === 'number' && field.unit) {
            return `${base} · ${field.unit}`;
        }
        return base;
    }

    function buildFieldTooltip(field) {
        const lines = [`${field.label} (${field.key})`, `Type: ${TYPE_LABELS[field.type] || field.type}`];
        if (Array.isArray(field.options) && field.options.length > 0) {
            lines.push(`Options: ${field.options.join(', ')}`);
        }
        if (field.unit) lines.push(`Unit: ${field.unit}`);
        if (field.min !== undefined || field.max !== undefined) {
            lines.push(`Range: ${field.min ?? '–'} .. ${field.max ?? '–'}`);
        }
        if (field.description) lines.push(field.description);
        return lines.join('\n');
    }

    function isSameTemplate(tpl, excluded) {
        if (!tpl || !excluded) return false;
        if (excluded.uuid && tpl.uuid && String(excluded.uuid).toLowerCase() === String(tpl.uuid).toLowerCase()) {
            return true;
        }
        if (excluded.id && tpl.id && String(excluded.id) === String(tpl.id)) {
            return true;
        }
        if (excluded.name && tpl.name && tpl.name === excluded.name) {
            if (!excluded.createdBy || !tpl.createdBy || excluded.createdBy === tpl.createdBy) {
                return true;
            }
        }
        return false;
    }

    /**
     * Extract ordered sections (ungrouped fields + named group bundles) from a single template.
     * Strips all stored values/defaults so only pure schema definitions are returned.
     *
     * @param {Object} template
     * @returns {{ sections: Array<Object>, totalFieldCount: number }}
     */
    function extractTemplateSections(template) {
        const meta = template?.metadata;
        if (!meta || typeof meta !== 'object') {
            return { sections: [], totalFieldCount: 0 };
        }

        let fieldsObj;
        let fieldOrder;
        if (meta.fields && typeof meta.fields === 'object') {
            fieldsObj = meta.fields;
            fieldOrder = Array.isArray(meta.fieldOrder) ? meta.fieldOrder : Object.keys(meta.fields);
        } else {
            fieldsObj = meta;
            fieldOrder = Array.isArray(meta.fieldOrder) ? meta.fieldOrder : Object.keys(meta);
        }

        const sections = [];
        let currentGroup = null;
        let totalFieldCount = 0;

        for (const rawKey of fieldOrder) {
            if (!rawKey || IGNORED_META_KEYS.has(rawKey)) continue;
            const rawDef = fieldsObj[rawKey];
            if (!rawDef || typeof rawDef !== 'object') continue;
            if (IGNORED_META_KEYS.has(rawDef.label)) continue;

            let type = String(rawDef.type || 'text').toLowerCase();
            if (type === 'select') type = 'dropdown';
            if (type === 'markdown' || (type === 'textarea' && rawDef.displayInNotes)) type = 'notes';

            if (type === 'group') {
                const groupLabel = (rawDef.label || rawKey.replace(/^group_/i, '').replace(/_group$/i, '')).trim() || rawKey;
                currentGroup = {
                    kind: 'group',
                    key: rawKey,
                    label: groupLabel,
                    description: rawDef.description || '',
                    groupMatchKey: normalizeGroupKey(groupLabel || rawKey),
                    children: []
                };
                sections.push(currentGroup);
                continue;
            }

            const cleanKey = rawDef.originalKey || rawKey;
            const fieldDef = {
                kind: 'field',
                key: cleanKey,
                matchKey: normalizeKey(cleanKey),
                label: (rawDef.label || cleanKey).trim(),
                type,
                required: Boolean(rawDef.required),
                description: rawDef.description || ''
            };

            if (Array.isArray(rawDef.options) && rawDef.options.length > 0) {
                fieldDef.options = rawDef.options.map(o => String(o));
            }
            if (type === 'number') {
                if (rawDef.min !== undefined && rawDef.min !== '') fieldDef.min = rawDef.min;
                if (rawDef.max !== undefined && rawDef.max !== '') fieldDef.max = rawDef.max;
                if (rawDef.unit) fieldDef.unit = String(rawDef.unit);
            }
            if (rawDef.term && typeof rawDef.term === 'object') {
                fieldDef.term = JSON.parse(JSON.stringify(rawDef.term));
            }
            if (rawDef.valueTerm && typeof rawDef.valueTerm === 'object') {
                fieldDef.valueTerm = JSON.parse(JSON.stringify(rawDef.valueTerm));
            }
            if (rawDef.displayInNotes !== undefined) {
                fieldDef.displayInNotes = Boolean(rawDef.displayInNotes);
            }

            totalFieldCount++;
            if (currentGroup) {
                currentGroup.children.push(fieldDef);
            } else {
                sections.push(fieldDef);
            }
        }

        // Remove empty group headers with zero child fields
        const nonEmptySections = sections.filter(s => s.kind !== 'group' || s.children.length > 0);
        return { sections: nonEmptySections, totalFieldCount };
    }

    function fieldMatchesQuery(field, q) {
        if (!q) return true;
        if (normalizeKey(field.label).includes(q)) return true;
        if (normalizeKey(field.key).includes(q)) return true;
        if (normalizeKey(field.type).includes(q)) return true;
        if (normalizeKey(TYPE_LABELS[field.type] || '').includes(q)) return true;
        if (field.description && normalizeKey(field.description).includes(q)) return true;
        if (field.unit && normalizeKey(field.unit).includes(q)) return true;
        if (Array.isArray(field.options) && field.options.some(opt => normalizeKey(opt).includes(q))) return true;
        return false;
    }

    /**
     * Build the filtered catalog of source templates and their fields/groups.
     *
     * @param {Array<Object>} ownTemplates
     * @param {Array<Object>} groupTemplates
     * @param {Object} [options={}]
     * @param {'all'|'own'|'shared'} [options.scope='all']
     * @param {string} [options.query='']
     * @param {Object|null} [options.excludeTemplate=null]
     * @returns {Array<Object>}
     */
    function extractTemplateCatalog(ownTemplates = [], groupTemplates = [], options = {}) {
        const scope = options.scope || 'all';
        const q = normalizeKey(options.query || '');
        const excludeTemplate = options.excludeTemplate || null;

        const pool = [];
        const seenIds = new Set();

        const pushSource = (list, source) => {
            if (!Array.isArray(list)) return;
            for (const tpl of list) {
                if (!tpl || typeof tpl !== 'object') continue;
                if (tpl.isLoadedProject || tpl.isProjectDraftTemplate) continue;
                if (isSameTemplate(tpl, excludeTemplate)) continue;

                const dedupKey = tpl.uuid
                    ? `uuid:${String(tpl.uuid).toLowerCase()}`
                    : (tpl.id ? `id:${tpl.id}` : `name:${source}:${tpl.name}:${tpl.createdBy || ''}`);
                if (seenIds.has(dedupKey)) continue;
                seenIds.add(dedupKey);

                pool.push({ tpl, source });
            }
        };

        if (scope === 'all' || scope === 'own') {
            pushSource(ownTemplates, 'own');
        }
        if (scope === 'all' || scope === 'shared') {
            pushSource(groupTemplates, 'shared');
        }

        const catalog = [];
        for (const { tpl, source } of pool) {
            const { sections, totalFieldCount } = extractTemplateSections(tpl);
            if (totalFieldCount === 0) continue;

            const tplName = String(tpl.name || 'Unnamed Template').trim();
            const tplNameMatches = q ? normalizeKey(tplName).includes(q) : true;

            let filteredSections = sections;
            if (q && !tplNameMatches) {
                filteredSections = [];
                for (const sec of sections) {
                    if (sec.kind === 'group') {
                        const groupMatches = normalizeKey(sec.label).includes(q);
                        if (groupMatches) {
                            filteredSections.push(sec);
                        } else {
                            const matchedChildren = sec.children.filter(ch => fieldMatchesQuery(ch, q));
                            if (matchedChildren.length > 0) {
                                filteredSections.push({ ...sec, children: matchedChildren });
                            }
                        }
                    } else if (fieldMatchesQuery(sec, q)) {
                        filteredSections.push(sec);
                    }
                }
            }

            if (filteredSections.length === 0) continue;

            const matchedFieldCount = filteredSections.reduce(
                (acc, s) => acc + (s.kind === 'group' ? s.children.length : 1),
                0
            );

            catalog.push({
                catalogId: tpl.uuid || tpl.id || `${source}::${tplName}::${tpl.createdBy || ''}`,
                templateId: tpl.id || null,
                templateUuid: tpl.uuid || null,
                templateName: tplName,
                source,
                ownerName: tpl.createdBy || null,
                totalFieldCount,
                matchedFieldCount,
                sections: filteredSections
            });
        }

        // Own templates first, then alphabetical by name
        catalog.sort((a, b) => {
            if (a.source !== b.source) return a.source === 'own' ? -1 : 1;
            return a.templateName.localeCompare(b.templateName, undefined, { sensitivity: 'base' });
        });

        return catalog;
    }

    /**
     * Compute which items from a group section should be inserted given already-present keys in the editor.
     *
     * @param {Object} groupSection
     * @param {Set<string>} existingKeysSet - Lowercased keys & `group::<label>` markers currently in the editor
     * @returns {{ itemsToInsert: Array<Object>, skippedCount: number, groupHeaderAlreadyExists: boolean }}
     */
    function computeGroupInsertItems(groupSection, existingKeysSet = new Set()) {
        if (!groupSection || groupSection.kind !== 'group') {
            return { itemsToInsert: [], skippedCount: 0, groupHeaderAlreadyExists: false };
        }

        const groupHeaderAlreadyExists = Boolean(
            groupSection.groupMatchKey && existingKeysSet.has(groupSection.groupMatchKey)
        );
        const childFields = Array.isArray(groupSection.children) ? groupSection.children : [];
        const newChildren = [];
        let skippedCount = 0;

        for (const ch of childFields) {
            if (existingKeysSet.has(ch.matchKey)) {
                skippedCount++;
            } else {
                newChildren.push(ch);
            }
        }

        const itemsToInsert = [];
        if (newChildren.length > 0 && !groupHeaderAlreadyExists) {
            itemsToInsert.push({
                kind: 'group',
                key: groupSection.key,
                label: groupSection.label,
                type: 'group',
                description: groupSection.description || ''
            });
        }
        for (const ch of newChildren) {
            itemsToInsert.push(ch);
        }

        return { itemsToInsert, skippedCount, groupHeaderAlreadyExists };
    }

    const templateFieldLibrary = {
        isOpen: false,
        scope: 'all',
        searchQuery: '',
        expandedTemplates: new Set(),
        editingTemplate: null,
        dragPayload: null,
        _itemRegistry: new Map(),

        extractTemplateSections,
        extractTemplateCatalog,
        computeGroupInsertItems,

        _syncModalLayout(activeTab = null) {
            if (typeof document === 'undefined') return;
            const modalContent = document.querySelector('#templateModal .modal-content');
            const pane = document.getElementById('mfFieldLibraryPane');
            const toggleBtn = document.getElementById('toggleFieldLibraryBtn');
            const metadataTab = document.getElementById('metadataContent');
            const isMetadataTabActive = activeTab
                ? activeTab === 'metadata'
                : Boolean(metadataTab && metadataTab.classList.contains('active'));

            const showSplit = this.isOpen && isMetadataTabActive;
            if (modalContent) {
                modalContent.classList.toggle('mf-template-modal-split', showSplit);
            }
            if (pane) {
                pane.style.display = showSplit ? 'flex' : 'none';
            }
            if (toggleBtn) {
                toggleBtn.classList.toggle('is-active', this.isOpen);
                toggleBtn.setAttribute('aria-pressed', this.isOpen ? 'true' : 'false');
            }
        },

        async toggle() {
            if (this.isOpen) {
                this.close();
            } else {
                await this.open();
            }
        },

        async open() {
            this.isOpen = true;
            this._syncModalLayout('metadata');

            // Ensure shared group templates are loaded if available
            const tm = typeof window !== 'undefined' ? window.templateManager : null;
            if (tm && (!Array.isArray(tm.groupTemplates) || tm.groupTemplates.length === 0) && typeof tm.loadGroupTemplates === 'function') {
                try {
                    await tm.loadGroupTemplates();
                } catch (_) {}
            }

            if (typeof window !== 'undefined' && window.metadataEditor?.ensureContainerDragListeners) {
                window.metadataEditor.ensureContainerDragListeners();
            }

            this.render();
            setTimeout(() => {
                document.getElementById('mfFieldLibSearch')?.focus();
            }, 30);
        },

        close() {
            this.isOpen = false;
            this.endDrag();
            this._syncModalLayout();
        },

        onModalOpen(editingTemplate = null) {
            this.editingTemplate = editingTemplate || null;
            this.isOpen = false;
            this.searchQuery = '';
            this.scope = 'all';
            this.expandedTemplates.clear();
            this.endDrag();
            this._syncModalLayout('metadata');
        },

        onModalClose() {
            this.editingTemplate = null;
            this.isOpen = false;
            this.endDrag();
            this._syncModalLayout();
        },

        onModalTabSwitch(tabName) {
            this._syncModalLayout(tabName);
            if (tabName === 'metadata' && this.isOpen) {
                this.refreshAddedStates();
            }
        },

        getExistingEditorKeys() {
            const keys = new Set();
            if (typeof document === 'undefined') return keys;
            const fields = document.querySelectorAll('#metadataFields .metadata-field');
            const editor = typeof window !== 'undefined' ? window.metadataEditor : null;

            fields.forEach(field => {
                const typeSel = field.querySelector('.field-type-selector');
                const labelInput = field.querySelector('.field-label-input');
                const nameInput = field.querySelector('.field-name-input');
                const fieldType = typeSel ? typeSel.value : 'text';
                const label = labelInput ? labelInput.value.trim() : '';

                if (fieldType === 'group') {
                    const gk = normalizeGroupKey(label);
                    if (gk) keys.add(gk);
                    return;
                }

                let key = nameInput ? nameInput.value.trim() : '';
                if (!key && label && editor?.generateKeyFromLabel) {
                    key = editor.generateKeyFromLabel(label, fieldType);
                }
                if (fieldType === 'derived_from') key = 'derived_from';
                if (fieldType === 'related_to') key = 'related_to';
                if (key) keys.add(normalizeKey(key));
            });

            return keys;
        },

        render() {
            if (typeof document === 'undefined' || !this.isOpen) return;
            const pane = document.getElementById('mfFieldLibraryPane');
            if (!pane) return;

            const tm = typeof window !== 'undefined' ? window.templateManager : null;
            const ownTemplates = Array.isArray(tm?.templates) ? tm.templates : [];
            const groupTemplates = Array.isArray(tm?.groupTemplates) ? tm.groupTemplates : [];

            const catalog = extractTemplateCatalog(ownTemplates, groupTemplates, {
                scope: this.scope,
                query: this.searchQuery,
                excludeTemplate: this.editingTemplate
            });
            const existingKeys = this.getExistingEditorKeys();
            const isSearching = Boolean(this.searchQuery.trim());

            // Auto-expand first template initially if none expanded and not searching
            if (!isSearching && this.expandedTemplates.size === 0 && catalog.length > 0) {
                this.expandedTemplates.add(catalog[0].catalogId);
            }

            this._itemRegistry.clear();
            let regSeq = 0;
            const registerItem = (payload) => {
                const id = `lib_${++regSeq}`;
                this._itemRegistry.set(id, payload);
                return id;
            };

            const listHtml = catalog.length === 0
                ? `<div class="mf-field-lib-empty">
                        ${isSearching
                            ? `No fields or templates matching "<strong>${escHtml(this.searchQuery.trim())}</strong>".`
                            : 'No other templates with metadata fields found.'}
                   </div>`
                : catalog.map(entry => {
                    const isExpanded = isSearching || this.expandedTemplates.has(entry.catalogId);
                    const sourceBadge = entry.source === 'shared'
                        ? `<span class="mf-field-lib-source-badge" title="${escHtml(entry.ownerName ? `Shared by ${entry.ownerName}` : 'Shared group template')}">Shared</span>`
                        : '';

                    const sectionsHtml = isExpanded
                        ? `<div class="mf-field-lib-tpl-body">
                            ${entry.sections.map(sec => {
                                if (sec.kind === 'group') {
                                    const gCalc = computeGroupInsertItems(sec, existingKeys);
                                    const allAdded = gCalc.itemsToInsert.length === 0;
                                    const groupRegId = registerItem({ kind: 'group', groupSection: sec });

                                    const childrenHtml = sec.children.map(ch => {
                                        const isAdded = existingKeys.has(ch.matchKey);
                                        const fieldRegId = registerItem({ kind: 'field', field: ch });
                                        return `
                                            <div class="mf-field-lib-item mf-field-lib-child ${isAdded ? 'is-added' : ''}"
                                                draggable="${isAdded ? 'false' : 'true'}"
                                                data-lib-id="${fieldRegId}"
                                                data-match-key="${escHtml(ch.matchKey)}"
                                                title="${escHtml(buildFieldTooltip(ch))}">
                                                <span class="mf-field-lib-grip" aria-hidden="true">⋮⋮</span>
                                                <div class="mf-field-lib-item-main">
                                                    <div class="mf-field-lib-item-label">${escHtml(ch.label)}</div>
                                                    <div class="mf-field-lib-item-meta">${escHtml(buildTypeSummary(ch))}</div>
                                                </div>
                                                ${isAdded
                                                    ? '<span class="mf-field-lib-added-badge" title="Already in template">✓ Added</span>'
                                                    : `<button type="button" class="mf-field-lib-add-btn" data-lib-id="${fieldRegId}" title="Add field to template">+</button>`}
                                            </div>
                                        `;
                                    }).join('');

                                    return `
                                        <div class="mf-field-lib-group">
                                            <div class="mf-field-lib-group-header ${allAdded ? 'is-added' : ''}"
                                                draggable="${allAdded ? 'false' : 'true'}"
                                                data-lib-id="${groupRegId}"
                                                data-group-match-key="${escHtml(sec.groupMatchKey)}"
                                                title="Drag or click + to add group &quot;${escHtml(sec.label)}&quot; with its fields">
                                                <span class="mf-field-lib-grip" aria-hidden="true">⋮⋮</span>
                                                <div class="mf-field-lib-group-title">
                                                    <span>${escHtml(sec.label)}</span>
                                                    <span class="mf-field-lib-count">${sec.children.length}</span>
                                                </div>
                                                ${allAdded
                                                    ? '<span class="mf-field-lib-added-badge" title="All fields in this group are already in template">✓ Added</span>'
                                                    : `<button type="button" class="mf-field-lib-add-group-btn" data-lib-id="${groupRegId}" title="Add group and all remaining fields">+ Group</button>`}
                                            </div>
                                            <div class="mf-field-lib-group-children">${childrenHtml}</div>
                                        </div>
                                    `;
                                }

                                const isAdded = existingKeys.has(sec.matchKey);
                                const fieldRegId = registerItem({ kind: 'field', field: sec });
                                return `
                                    <div class="mf-field-lib-item ${isAdded ? 'is-added' : ''}"
                                        draggable="${isAdded ? 'false' : 'true'}"
                                        data-lib-id="${fieldRegId}"
                                        data-match-key="${escHtml(sec.matchKey)}"
                                        title="${escHtml(buildFieldTooltip(sec))}">
                                        <span class="mf-field-lib-grip" aria-hidden="true">⋮⋮</span>
                                        <div class="mf-field-lib-item-main">
                                            <div class="mf-field-lib-item-label">${escHtml(sec.label)}</div>
                                            <div class="mf-field-lib-item-meta">${escHtml(buildTypeSummary(sec))}</div>
                                        </div>
                                        ${isAdded
                                            ? '<span class="mf-field-lib-added-badge" title="Already in template">✓ Added</span>'
                                            : `<button type="button" class="mf-field-lib-add-btn" data-lib-id="${fieldRegId}" title="Add field to template">+</button>`}
                                    </div>
                                `;
                            }).join('')}
                        </div>`
                        : '';

                    return `
                        <div class="mf-field-lib-tpl ${isExpanded ? 'is-expanded' : ''}" data-catalog-id="${escHtml(entry.catalogId)}">
                            <button type="button" class="mf-field-lib-tpl-header" data-toggle-catalog="${escHtml(entry.catalogId)}">
                                <span class="mf-field-lib-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
                                <span class="mf-field-lib-tpl-name" title="${escHtml(entry.templateName)}">${escHtml(entry.templateName)}</span>
                                ${sourceBadge}
                                <span class="mf-field-lib-count">${entry.matchedFieldCount}</span>
                            </button>
                            ${sectionsHtml}
                        </div>
                    `;
                }).join('');

            // Preserve search input focus/cursor & scroll position across re-renders
            const prevSearch = document.getElementById('mfFieldLibSearch');
            const hadSearchFocus = prevSearch && document.activeElement === prevSearch;
            const cursorPos = hadSearchFocus ? prevSearch.selectionStart : null;
            const prevList = pane.querySelector('.mf-field-lib-list');
            const prevScrollTop = prevList ? prevList.scrollTop : 0;

            pane.innerHTML = `
                <div class="mf-field-lib-header">
                    <div class="mf-field-lib-title-row">
                        <span class="mf-field-lib-title">Field Library</span>
                        <button type="button" class="mf-field-lib-close" id="mfFieldLibCloseBtn" title="Close Field Library">&times;</button>
                    </div>
                    <input type="text" id="mfFieldLibSearch" class="mf-field-lib-search"
                        placeholder="Search fields, groups, templates..."
                        value="${escHtml(this.searchQuery)}" autocomplete="off">
                    <div class="mf-field-lib-scopes" role="tablist" aria-label="Template source filter">
                        <button type="button" class="mf-field-lib-scope-btn ${this.scope === 'all' ? 'active' : ''}" data-scope="all">All</button>
                        <button type="button" class="mf-field-lib-scope-btn ${this.scope === 'own' ? 'active' : ''}" data-scope="own">Own</button>
                        <button type="button" class="mf-field-lib-scope-btn ${this.scope === 'shared' ? 'active' : ''}" data-scope="shared">Shared</button>
                    </div>
                </div>
                <div class="mf-field-lib-list">${listHtml}</div>
                <div class="mf-field-lib-footer">Click <strong>+</strong> or drag fields &amp; groups into Metadata Fields.</div>
            `;

            this._bindPaneEvents(pane);

            const newList = pane.querySelector('.mf-field-lib-list');
            if (newList && prevScrollTop > 0) {
                newList.scrollTop = prevScrollTop;
            }
            if (hadSearchFocus) {
                const newSearch = document.getElementById('mfFieldLibSearch');
                if (newSearch) {
                    newSearch.focus();
                    if (typeof cursorPos === 'number') {
                        newSearch.setSelectionRange(cursorPos, cursorPos);
                    }
                }
            }
        },

        _bindPaneEvents(pane) {
            document.getElementById('mfFieldLibCloseBtn')?.addEventListener('click', () => this.close());

            const searchInput = document.getElementById('mfFieldLibSearch');
            searchInput?.addEventListener('input', (e) => {
                this.searchQuery = e.target.value;
                this.render();
            });

            pane.querySelectorAll('.mf-field-lib-scope-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const nextScope = btn.getAttribute('data-scope');
                    if (nextScope && nextScope !== this.scope) {
                        this.scope = nextScope;
                        this.render();
                    }
                });
            });

            pane.querySelectorAll('[data-toggle-catalog]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const cid = btn.getAttribute('data-toggle-catalog');
                    if (!cid) return;
                    if (this.expandedTemplates.has(cid)) {
                        this.expandedTemplates.delete(cid);
                    } else {
                        this.expandedTemplates.add(cid);
                    }
                    this.render();
                });
            });

            pane.querySelectorAll('.mf-field-lib-add-btn, .mf-field-lib-add-group-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const regId = btn.getAttribute('data-lib-id');
                    const payload = this._itemRegistry.get(regId);
                    if (!payload) return;
                    if (payload.kind === 'group') {
                        this.addGroupSection(payload.groupSection, null);
                    } else if (payload.kind === 'field') {
                        this.addSingleField(payload.field, null);
                    }
                });
            });

            pane.querySelectorAll('[draggable="true"][data-lib-id]').forEach(el => {
                el.addEventListener('dragstart', (e) => {
                    const regId = el.getAttribute('data-lib-id');
                    const payload = this._itemRegistry.get(regId);
                    if (!payload) {
                        e.preventDefault();
                        return;
                    }
                    this.startDrag(payload, e, el);
                });
                el.addEventListener('dragend', () => {
                    el.classList.remove('is-dragging');
                    this.endDrag();
                });
            });
        },

        /**
         * Live-sync `✓ Added` / `+` badges without resetting scroll or search focus.
         */
        refreshAddedStates() {
            if (typeof document === 'undefined' || !this.isOpen) return;
            const pane = document.getElementById('mfFieldLibraryPane');
            if (!pane) return;
            this.render();
        },

        addSingleField(fieldItem, insertBeforeEl = null) {
            if (!fieldItem || typeof window === 'undefined' || !window.metadataEditor?.insertFieldDefinition) {
                return false;
            }
            const existingKeys = this.getExistingEditorKeys();
            if (existingKeys.has(fieldItem.matchKey)) {
                return false;
            }
            const insertedEl = window.metadataEditor.insertFieldDefinition(fieldItem.key, fieldItem, insertBeforeEl);
            if (insertedEl && !insertBeforeEl && typeof insertedEl.scrollIntoView === 'function') {
                insertedEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
            this.refreshAddedStates();
            return Boolean(insertedEl);
        },

        addGroupSection(groupSection, insertBeforeEl = null) {
            if (!groupSection || typeof window === 'undefined' || !window.metadataEditor?.insertFieldDefinition) {
                return 0;
            }
            const existingKeys = this.getExistingEditorKeys();
            const { itemsToInsert } = computeGroupInsertItems(groupSection, existingKeys);
            if (itemsToInsert.length === 0) return 0;

            let lastInserted = null;
            for (const item of itemsToInsert) {
                lastInserted = window.metadataEditor.insertFieldDefinition(item.key, item, insertBeforeEl, { skipPreviewUpdate: true });
            }
            window.metadataEditor.updateFieldPositions();
            window.metadataEditor.updateJsonPreview();

            if (lastInserted && !insertBeforeEl && typeof lastInserted.scrollIntoView === 'function') {
                lastInserted.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
            this.refreshAddedStates();
            return itemsToInsert.length;
        },

        // =================== DRAG & DROP FROM LIBRARY TO EDITOR ===================

        startDrag(payload, event, sourceEl = null) {
            this.dragPayload = payload;
            if (sourceEl) sourceEl.classList.add('is-dragging');
            if (event?.dataTransfer) {
                event.dataTransfer.effectAllowed = 'copy';
                try {
                    event.dataTransfer.setData('application/x-metafold-library-item', payload.kind);
                    event.dataTransfer.setData('text/plain', payload.kind === 'group' ? payload.groupSection?.label : payload.field?.label);
                } catch (_) {}
            }
            if (typeof window !== 'undefined' && window.metadataEditor) {
                window.metadataEditor.createDropIndicator();
                window.metadataEditor.ensureContainerDragListeners();
            }
            if (typeof document !== 'undefined') {
                document.getElementById('metadataFields')?.classList.add('mf-library-drop-active');
            }
        },

        isDraggingLibraryItem() {
            return Boolean(this.dragPayload);
        },

        completeLibraryDrop(insertBeforeEl = null) {
            const payload = this.dragPayload;
            this.endDrag();
            if (!payload) return false;

            if (payload.kind === 'group') {
                return this.addGroupSection(payload.groupSection, insertBeforeEl) > 0;
            }
            if (payload.kind === 'field') {
                return this.addSingleField(payload.field, insertBeforeEl);
            }
            return false;
        },

        endDrag() {
            this.dragPayload = null;
            if (typeof document !== 'undefined') {
                document.getElementById('metadataFields')?.classList.remove('mf-library-drop-active');
            }
            if (typeof window !== 'undefined' && window.metadataEditor) {
                window.metadataEditor.stopAutoScroll?.();
                const ind = window.metadataEditor.dragState?.dropIndicator;
                if (ind) {
                    ind.style.display = 'none';
                    if (ind.parentNode) ind.remove();
                }
            }
        }
    };

    return templateFieldLibrary;
}));
