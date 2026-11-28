/**
 * MetaFold Template UUID & Compact QR/DataMatrix URI Helper
 *
 * Shared between Electron main process (CommonJS) and renderer process (window.metafoldTemplateUuid).
 * Provides RFC 4122 UUID v4 generation, normalization, validation, and compact URI parsing
 * (`metafold:tpl:<uuid>`, `metafold://template/<uuid>`, raw UUID, or query/hash UUID params).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.metafoldTemplateUuid = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const TEMPLATE_URI_PREFIX = 'metafold:tpl:';
    const PROJECT_URI_PREFIX = 'metafold:proj:';
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const EMBEDDED_UUID_REGEX = /([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/i;

    /**
     * Check whether a value is a valid RFC 4122 UUID (v1-v5).
     * @param {*} value
     * @returns {boolean}
     */
    function isValidUuid(value) {
        return typeof value === 'string' && UUID_REGEX.test(value.trim());
    }

    /**
     * Return canonical lowercase UUID string or null when invalid.
     * @param {*} value
     * @returns {string|null}
     */
    function normalizeUuid(value) {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim().toLowerCase();
        return UUID_REGEX.test(trimmed) ? trimmed : null;
    }

    /**
     * Generate a new RFC 4122 v4 UUID string (lowercase).
     * @returns {string}
     */
    function generateTemplateUuid() {
        try {
            if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
                return globalThis.crypto.randomUUID().toLowerCase();
            }
        } catch (_) {
            // Fall through to Node crypto or PRNG fallback
        }

        try {
            if (typeof require === 'function') {
                const nodeCrypto = require('crypto');
                if (nodeCrypto && typeof nodeCrypto.randomUUID === 'function') {
                    return nodeCrypto.randomUUID().toLowerCase();
                }
            }
        } catch (_) {
            // Fall through
        }

        const bytes = new Uint8Array(16);
        try {
            if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
                globalThis.crypto.getRandomValues(bytes);
            } else {
                for (let i = 0; i < 16; i++) {
                    bytes[i] = Math.floor(Math.random() * 256);
                }
            }
        } catch (_) {
            for (let i = 0; i < 16; i++) {
                bytes[i] = Math.floor(Math.random() * 256);
            }
        }

        bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
        bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant

        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0'));
        return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
    }

    /**
     * Return the template's normalized UUID if valid, or generate a new one.
     * Does not mutate the input object.
     * @param {Object} [template]
     * @returns {string}
     */
    function ensureTemplateUuid(template) {
        if (template && typeof template === 'object') {
            const existing = normalizeUuid(template.uuid);
            if (existing) return existing;
        }
        return generateTemplateUuid();
    }

    /**
     * Return a shallow/updated copy or mutate in place with a valid uuid.
     * @param {Object} template
     * @param {boolean} [forceNew=false]
     * @returns {string} Assigned UUID
     */
    function assignTemplateUuid(template, forceNew = false) {
        if (!template || typeof template !== 'object') {
            return generateTemplateUuid();
        }
        const nextUuid = forceNew ? generateTemplateUuid() : ensureTemplateUuid(template);
        template.uuid = nextUuid;
        return nextUuid;
    }

    /**
     * Format compact MetaFold URI for QR/DataMatrix encoding.
     * @param {string} uuid
     * @returns {string|null}
     */
    function formatTemplateUri(uuid) {
        const normalized = normalizeUuid(uuid);
        return normalized ? `${TEMPLATE_URI_PREFIX}${normalized}` : null;
    }

    /**
     * Normalize common Windows German (QWERTZ) vs US-HID barcode scanner keyboard
     * layout mismatches on MetaFold URIs and UUIDs (e.g. `:` typed as `Ö`, `-` as `ß`, `/` as `-`).
     * Only activates when the input clearly matches a mangled MetaFold URI or UUID pattern.
     *
     * @param {*} rawInput
     * @returns {{ value: string, layoutCorrected: boolean }}
     */
    function normalizeHidKeyboardLayout(rawInput) {
        if (typeof rawInput !== 'string') {
            return { value: '', layoutCorrected: false };
        }
        const trimmed = rawInput.trim();
        if (!trimmed) {
            return { value: '', layoutCorrected: false };
        }

        // Case 1: Mangled `metafold:tpl:<uuid>` or `metafold:proj:<uuid>` (e.g. `metafoldÖtplÖ...ß...`)
        const mangledCompact = trimmed.match(/^metafold[Öö;](tpl|proj)[Öö;]([0-9a-fß-]+)$/i);
        if (mangledCompact) {
            const prefix = mangledCompact[1].toLowerCase();
            const fixedUuid = mangledCompact[2].replace(/ß/g, '-');
            if (isValidUuid(fixedUuid)) {
                return {
                    value: `metafold:${prefix}:${fixedUuid.toLowerCase()}`,
                    layoutCorrected: true
                };
            }
        }

        // Case 2: Mangled `metafold://template/<uuid>` or `metafold://project/<uuid>`
        // On DE QWERTZ with US-HID, `:` -> `Ö`, `/` -> `-` (so `://` -> `Ö--` and `/<uuid>` -> `-<uuid>`).
        const mangledDeepLink = trimmed.match(/^metafold[Öö;]--(template|project)-([0-9a-fß-]+)$/i);
        if (mangledDeepLink) {
            const kind = mangledDeepLink[1].toLowerCase();
            const fixedUuid = mangledDeepLink[2].replace(/ß/g, '-');
            if (isValidUuid(fixedUuid)) {
                return {
                    value: `metafold://${kind}/${fixedUuid.toLowerCase()}`,
                    layoutCorrected: true
                };
            }
        }

        // Case 3: Mangled bare UUID where `-` was typed as `ß`
        if (/^[0-9a-f]{8}ß[0-9a-f]{4}ß[1-5][0-9a-f]{3}ß[89ab][0-9a-f]{3}ß[0-9a-f]{12}$/i.test(trimmed)) {
            const fixedUuid = trimmed.replace(/ß/g, '-').toLowerCase();
            if (isValidUuid(fixedUuid)) {
                return {
                    value: fixedUuid,
                    layoutCorrected: true
                };
            }
        }

        return { value: trimmed, layoutCorrected: false };
    }

    /**
     * Internal parser for template codes against an already trimmed/normalized string.
     * @param {string} trimmed
     * @returns {{ matched: boolean, uuid: string|null, format: 'uri'|'raw'|'url'|null }}
     */
    function _parseTemplateCodeDirect(trimmed) {
        // 1. Compact MetaFold URI: metafold:tpl:<uuid>
        const tplUriMatch = trimmed.match(/^metafold:tpl:([^\s?#]+)/i);
        if (tplUriMatch) {
            const uuid = normalizeUuid(tplUriMatch[1]);
            if (uuid) {
                return { matched: true, uuid, format: 'uri' };
            }
        }

        // 2. Deep-link scheme: metafold://template/<uuid>
        const schemeMatch = trimmed.match(/^metafold:\/\/template\/([^\s?#]+)/i);
        if (schemeMatch) {
            const uuid = normalizeUuid(schemeMatch[1]);
            if (uuid) {
                return { matched: true, uuid, format: 'uri' };
            }
        }

        // 3. Bare UUID string
        const rawUuid = normalizeUuid(trimmed);
        if (rawUuid) {
            return { matched: true, uuid: rawUuid, format: 'raw' };
        }

        // 4. URL query or hash parameter (?templateUuid=... / ?tpl=... / #tpl=...)
        const paramMatch = trimmed.match(/(?:[?&#](?:templateUuid|tpl)=)([^&#\s]+)/i);
        if (paramMatch) {
            let candidate = paramMatch[1];
            try {
                candidate = decodeURIComponent(candidate);
            } catch (_) {
                // Use raw captured token
            }
            const extracted = candidate.match(EMBEDDED_UUID_REGEX);
            const uuid = extracted ? normalizeUuid(extracted[1]) : normalizeUuid(candidate);
            if (uuid) {
                return { matched: true, uuid, format: 'url' };
            }
        }

        return { matched: false, uuid: null, format: null };
    }

    /**
     * Parse scanned/entered template codes into canonical UUID.
     * Supports:
     * - `metafold:tpl:<uuid>`
     * - `metafold://template/<uuid>`
     * - bare `<uuid>`
     * - URLs containing `templateUuid=<uuid>` or `tpl=<uuid>` (query or hash)
     *
     * @param {*} rawInput
     * @returns {{ matched: boolean, uuid: string|null, format: 'uri'|'raw'|'url'|null }}
     */
    function parseTemplateCode(rawInput) {
        if (typeof rawInput !== 'string') {
            return { matched: false, uuid: null, format: null };
        }
        const trimmed = rawInput.trim();
        if (!trimmed) {
            return { matched: false, uuid: null, format: null };
        }

        const direct = _parseTemplateCodeDirect(trimmed);
        if (direct.matched) return direct;

        const normalized = normalizeHidKeyboardLayout(trimmed);
        if (normalized.layoutCorrected) {
            return _parseTemplateCodeDirect(normalized.value);
        }

        return { matched: false, uuid: null, format: null };
    }

    /**
     * Format compact MetaFold Project URI for QR/DataMatrix encoding.
     * @param {string} uuid
     * @returns {string|null}
     */
    function formatProjectUri(uuid) {
        const normalized = normalizeUuid(uuid);
        return normalized ? `${PROJECT_URI_PREFIX}${normalized}` : null;
    }

    /**
     * Internal parser for project codes against an already trimmed/normalized string.
     * @param {string} trimmed
     * @returns {{ matched: boolean, uuid: string|null, format: 'uri'|'raw'|'url'|null }}
     */
    function _parseProjectCodeDirect(trimmed) {
        // 1. Compact MetaFold Project URI: metafold:proj:<uuid>
        const projUriMatch = trimmed.match(/^metafold:proj:([^\s?#]+)/i);
        if (projUriMatch) {
            const uuid = normalizeUuid(projUriMatch[1]);
            if (uuid) {
                return { matched: true, uuid, format: 'uri' };
            }
        }

        // 2. Deep-link scheme: metafold://project/<uuid>
        const schemeMatch = trimmed.match(/^metafold:\/\/project\/([^\s?#]+)/i);
        if (schemeMatch) {
            const uuid = normalizeUuid(schemeMatch[1]);
            if (uuid) {
                return { matched: true, uuid, format: 'uri' };
            }
        }

        // 3. Bare UUID string
        const rawUuid = normalizeUuid(trimmed);
        if (rawUuid) {
            return { matched: true, uuid: rawUuid, format: 'raw' };
        }

        // 4. URL query or hash parameter (?projectUuid=... / ?proj=... / #proj=...)
        const paramMatch = trimmed.match(/(?:[?&#](?:projectUuid|proj)=)([^&#\s]+)/i);
        if (paramMatch) {
            let candidate = paramMatch[1];
            try {
                candidate = decodeURIComponent(candidate);
            } catch (_) {
                // Use raw captured token
            }
            const extracted = candidate.match(EMBEDDED_UUID_REGEX);
            const uuid = extracted ? normalizeUuid(extracted[1]) : normalizeUuid(candidate);
            if (uuid) {
                return { matched: true, uuid, format: 'url' };
            }
        }

        return { matched: false, uuid: null, format: null };
    }

    /**
     * Parse scanned/entered project codes into canonical UUID.
     * Strictly ignores template URIs (`metafold:tpl:...`, `metafold://template/...`).
     * Supports:
     * - `metafold:proj:<uuid>`
     * - `metafold://project/<uuid>`
     * - bare `<uuid>`
     * - URLs containing `projectUuid=<uuid>` or `proj=<uuid>` (query or hash)
     *
     * @param {*} rawInput
     * @returns {{ matched: boolean, uuid: string|null, format: 'uri'|'raw'|'url'|null }}
     */
    function parseProjectCode(rawInput) {
        if (typeof rawInput !== 'string') {
            return { matched: false, uuid: null, format: null };
        }
        const trimmed = rawInput.trim();
        if (!trimmed) {
            return { matched: false, uuid: null, format: null };
        }

        const direct = _parseProjectCodeDirect(trimmed);
        if (direct.matched) return direct;

        const normalized = normalizeHidKeyboardLayout(trimmed);
        if (normalized.layoutCorrected) {
            return _parseProjectCodeDirect(normalized.value);
        }

        return { matched: false, uuid: null, format: null };
    }

    /**
     * Unified parser for any scanned/entered MetaFold code (template, project, or ambiguous bare UUID).
     * Applies defensive DE/US HID keyboard layout normalization when needed.
     *
     * @param {*} rawInput
     * @returns {{ matched: boolean, kind: 'template'|'project'|'ambiguous_uuid'|'unknown', uuid: string|null, format: 'uri'|'raw'|'url'|null, normalizedInput: string, layoutCorrected: boolean }}
     */
    function parseAnyCode(rawInput) {
        if (typeof rawInput !== 'string') {
            return { matched: false, kind: 'unknown', uuid: null, format: null, normalizedInput: '', layoutCorrected: false };
        }
        const { value: candidate, layoutCorrected } = normalizeHidKeyboardLayout(rawInput);
        if (!candidate) {
            return { matched: false, kind: 'unknown', uuid: null, format: null, normalizedInput: '', layoutCorrected: false };
        }

        const tpl = _parseTemplateCodeDirect(candidate);
        if (tpl.matched && tpl.format !== 'raw') {
            return {
                matched: true,
                kind: 'template',
                uuid: tpl.uuid,
                format: tpl.format,
                normalizedInput: candidate,
                layoutCorrected
            };
        }

        const proj = _parseProjectCodeDirect(candidate);
        if (proj.matched && proj.format !== 'raw') {
            return {
                matched: true,
                kind: 'project',
                uuid: proj.uuid,
                format: proj.format,
                normalizedInput: candidate,
                layoutCorrected
            };
        }

        if (tpl.matched && tpl.format === 'raw') {
            return {
                matched: true,
                kind: 'ambiguous_uuid',
                uuid: tpl.uuid,
                format: 'raw',
                normalizedInput: candidate,
                layoutCorrected
            };
        }

        return {
            matched: false,
            kind: 'unknown',
            uuid: null,
            format: null,
            normalizedInput: candidate,
            layoutCorrected: false
        };
    }

    /**
     * Extract canonical project UUID from a scanned URI/code, or return trimmed input unchanged
     * for non-UUID sample IDs, project names, and anchors.
     * @param {*} rawInput
     * @returns {*}
     */
    function extractProjectRefId(rawInput) {
        if (typeof rawInput !== 'string') {
            return rawInput;
        }
        const trimmed = rawInput.trim();
        if (!trimmed) {
            return trimmed;
        }
        const parsed = parseProjectCode(trimmed);
        if (parsed.matched && parsed.uuid) {
            return parsed.uuid;
        }
        return trimmed;
    }

    return {
        TEMPLATE_URI_PREFIX,
        PROJECT_URI_PREFIX,
        UUID_REGEX,
        isValidUuid,
        normalizeUuid,
        normalizeHidKeyboardLayout,
        generateTemplateUuid,
        ensureTemplateUuid,
        assignTemplateUuid,
        formatTemplateUri,
        parseTemplateCode,
        formatProjectUri,
        parseProjectCode,
        parseAnyCode,
        extractProjectRefId
    };
}));
