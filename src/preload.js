const { contextBridge, ipcRenderer, webUtils } = require('electron');

// MetaFold v0.0.1 - Secure API for renderer process
contextBridge.exposeInMainWorld('electronAPI', {
    // =================== VERSION INFO ===================
    version: '0.0.1',
    appName: 'MetaFold',
    author: 'Dr. Thomas Zobel',
    license: 'MIT',

    // =================== CORE PROJECT APIS ===================

    // Open folder dialog
    selectFolder: () => ipcRenderer.invoke('select-folder'),
    selectFolders: () => ipcRenderer.invoke('select-folders'),

    // Resolve the absolute path of a File/folder dropped into the window
    // (File.path was removed in newer Electron versions; legacy builds still expose it)
    getPathForFile: (file) => {
        try {
            if (webUtils && typeof webUtils.getPathForFile === 'function') {
                return webUtils.getPathForFile(file);
            }
        } catch (_) { /* fall through */ }
        return (file && file.path) || '';
    },
    selectFile: (options) => ipcRenderer.invoke('select-file', options),
    showOpenDialog: (options) => ipcRenderer.invoke('select-file', options),
    showSaveDialog: (options) => ipcRenderer.invoke('show-save-dialog', options),
    showMessageBox: (options) => ipcRenderer.invoke('show-message-box', options),
    getSubfolders: (projectPaths) => ipcRenderer.invoke('get-subfolders', projectPaths),
    harvestProjects: (exportPath, projectsData) => ipcRenderer.invoke('harvest-projects', exportPath, projectsData),

    // Create project (Main API)
    createProject: (basePath, projectName, structure, metadata = null, options = {}) =>
        ipcRenderer.invoke('create-project', basePath, projectName, structure, metadata, options),

    // Create folder structure (Legacy for compatibility)
    createFolders: (targetPath, structure) =>
        ipcRenderer.invoke('create-folders', targetPath, structure),

    // Open folder in explorer (with on-demand missing path relocation dialog)
    openFolder: (folderPath, userInfo = null) =>
        ipcRenderer.invoke('open-folder', folderPath, userInfo),

    // Show file/item highlighted in its parent folder in Explorer (does NOT launch associated app like ZEN)
    showItemInFolder: (itemPath) =>
        ipcRenderer.invoke('show-item-in-folder', itemPath),

    // Open a file (e.g. .metafold-sidecar.json) with its default application
    openFile: (filePath) =>
        ipcRenderer.invoke('open-file', filePath),

    // Platform info
    platform: process.platform,

    // Clipboard
    copyToClipboard: (text) => ipcRenderer.invoke('write-to-clipboard', text),

    // =================== FILE OPERATIONS ===================

    // Load JSON file
    loadJsonFile: () => ipcRenderer.invoke('load-json-file'),

    // Save JSON file - DUAL SUPPORT: Original + New Direct API
    saveJsonFile: (data, filePath = null) => {
        if (filePath) {
            // NEW: Direct save to specified path
            return ipcRenderer.invoke('save-json-file-direct', filePath, data);
        } else {
            // ORIGINAL: Show save dialog
            return ipcRenderer.invoke('save-json-file', data);
        }
    },

    // File writing for export
    writeFile: (filePath, content) => ipcRenderer.invoke('writeFile', filePath, content),

    // File reading
    readFile: (filePath) => ipcRenderer.invoke('readFile', filePath),

    // ZIP archive bundle writing and reading
    writeZipFile: (filePath, files) => ipcRenderer.invoke('write-zip-file', filePath, files),
    readZipFile: (filePath) => ipcRenderer.invoke('read-zip-file', filePath),

    // Copy file from source to destination
    copyFile: (srcPath, destPath) => ipcRenderer.invoke('copyFile', srcPath, destPath),

    // Ensure directory exists
    ensureDir: (dirPath) => ipcRenderer.invoke('ensureDir', dirPath),
    
    // List directory contents
    listDirectory: (dirPath) => ipcRenderer.invoke('list-directory', dirPath),

    // Get application path
    getAppPath: () => ipcRenderer.invoke('getAppPath'),

    // Open external URL in default browser
    openExternal: (url) => ipcRenderer.invoke('open-external', url),

    // =================== TEMPLATE APIS ===================

    // Template Import/Export APIs
    importTemplatesFromFile: (importType = 'single') =>
        ipcRenderer.invoke('import-templates-from-file', importType),

    exportTemplatesToLocation: (templates, exportType = 'multiple', defaultPath = null) =>
        ipcRenderer.invoke('export-templates-to-location', templates, exportType, defaultPath),

    // Template directory and file operations
    getTemplatesDirectory: (userInfo) =>
        ipcRenderer.invoke('get-templates-directory', userInfo),

    getMetaFoldDirectory: () =>
        ipcRenderer.invoke('get-metafold-directory'),

    loadAllTemplates: (userInfo) =>
        ipcRenderer.invoke('load-all-templates', userInfo),

    saveTemplateToFile: (template, userInfo) =>
        ipcRenderer.invoke('save-template-to-file', template, userInfo),

    // Group template functions for sharing
    loadGroupTemplates: (groupName, userInfo) =>
        ipcRenderer.invoke('load-group-templates', groupName, userInfo),

    watchTemplatesDirectory: (userInfo) =>
        ipcRenderer.invoke('watch-templates-directory', userInfo),

    // Template file management operations
    deleteTemplateFile: (filePath) =>
        ipcRenderer.invoke('delete-template-file', filePath),

    updateTemplateFile: (templateData) =>
        ipcRenderer.invoke('update-template-file', templateData),

    loadTemplateFromFile: (filePath) =>
        ipcRenderer.invoke('load-template-from-file', filePath),

    loadTemplateDefaults: (userInfo = null) =>
        ipcRenderer.invoke('load-template-defaults', userInfo),

    saveTemplateDefaults: (defaultsMap, userInfo = null) =>
        ipcRenderer.invoke('save-template-defaults', defaultsMap, userInfo),

    fetchRepoJson: (url, options = {}) =>
        ipcRenderer.invoke('fetch-repo-json', url, options),

    // =================== PROJECT ENHANCEMENT ===================

    // Insert links into README files
    insertLinksIntoReadme: async (projectPath, elabftwUrl, omeroUrl, projectName = null, rspaceUrl = null, omeroGroupName = null) => {
        return await ipcRenderer.invoke('insert-links-into-readme', projectPath, elabftwUrl, omeroUrl, projectName, rspaceUrl, omeroGroupName);
    },

    // Upload project metadata and README.html to elabFTW experiment as attachments
    uploadProjectFilesToElabFTW: (params) => ipcRenderer.invoke('upload-project-files-to-elabftw', params),

    // Regenerate README.html with metadata and integration links
    regenerateReadmeHtml: async (projectPath, metadata, projectName, elabftwUrl = null, omeroUrl = null) => {
        return await ipcRenderer.invoke('regenerate-readme-html', projectPath, metadata, projectName, elabftwUrl, omeroUrl);
    },

    // Update project metadata, notes, changelog, history, README & user index
    updateProjectMetadata: (projectPath, patch, options = {}) =>
        ipcRenderer.invoke('update-project-metadata', projectPath, patch, options),

    // Generate README HTML content without saving (for metadataLoader)
    generateReadmeHtmlContent: (metadata, projectName, elabftwUrl, omeroUrl) =>
        ipcRenderer.invoke('generate-readme-html-content', metadata, projectName, elabftwUrl, omeroUrl),

    // Save HTML file with save dialog
    saveHtmlFile: (htmlContent, suggestedFilename) =>
        ipcRenderer.invoke('save-html-file', htmlContent, suggestedFilename),

    // =================== SECURITY & STORAGE APIS ===================

    // Check if secure storage is available
    isSecureStorageAvailable: () => ipcRenderer.invoke('secure-storage-available'),

    // Encrypt data using Electron safeStorage
    encryptData: (plaintext) => ipcRenderer.invoke('encrypt-data', plaintext),

    // Decrypt data using Electron safeStorage
    decryptData: (encryptedData, method = 'safeStorage') =>
        ipcRenderer.invoke('decrypt-data', encryptedData, method),

    // Migrate plaintext credentials to encrypted format
    migrateCredentials: (credentials) => ipcRenderer.invoke('migrate-credentials', credentials),

    // Generate secure random salt
    generateSalt: () => ipcRenderer.invoke('generate-salt'),

    // =================== PROJECT SCANNER APIS ===================

    // Project Scanner APIs
    scanMetaFoldProjects: (basePath, maxDepth = 5, options = {}) =>
        ipcRenderer.invoke('scan-metafold-projects', basePath, maxDepth, options),

    getProjectDetails: (projectPath) =>
        ipcRenderer.invoke('get-project-details', projectPath),

    getProjectsStatistics: (projects) =>
        ipcRenderer.invoke('get-projects-statistics', projects),

    // =================== LIVING USER INDEX & ID DICTIONARY APIS ===================

    getUserIndexConfig: (userInfo = null) => ipcRenderer.invoke('get-user-index-config', userInfo),

    saveUserIndexConfig: (userInfo = null, config = {}) =>
        ipcRenderer.invoke('save-user-index-config', userInfo, config),

    testUserIndexFolder: (customFolder = '', userInfo = null, customFileName = '') =>
        ipcRenderer.invoke('test-user-index-folder', customFolder, userInfo, customFileName),

    inspectUserIndexFolder: (customFolder = '', userInfo = null, customFileName = '') =>
        ipcRenderer.invoke('inspect-user-index-folder', customFolder, userInfo, customFileName),

    saveSharedUserProfile: (userInfo = null, profileBundle = {}) =>
        ipcRenderer.invoke('save-shared-user-profile', userInfo, profileBundle),

    loadUserIndex: (userInfo = null) => ipcRenderer.invoke('load-user-index', userInfo),

    upsertUserIndexProject: (projectPath, baseRoot = null, userInfo = null) =>
        ipcRenderer.invoke('upsert-user-index-project', projectPath, baseRoot, userInfo),

    mergeProjectsIntoUserIndex: (projects, basePath = null, userInfo = null) =>
        ipcRenderer.invoke('merge-projects-into-user-index', projects, basePath, userInfo),

    removeFromUserIndex: (projectPath, userInfo = null) =>
        ipcRenderer.invoke('remove-from-user-index', projectPath, userInfo),

    clearUserIndex: (userInfo = null) => ipcRenderer.invoke('clear-user-index', userInfo),

    onUserIndexUpdated: (callback) => {
        ipcRenderer.on('user-index-updated', (event, data) => callback(data));
    },

    saveIdValues: (metadata, username) => ipcRenderer.invoke('save-id-values', metadata, username),
    
    harvestIdsFromFolder: (dirPath, recursive, username) => 
        ipcRenderer.invoke('harvest-ids-from-folder', dirPath, recursive, username),
        
    loadIdDictionary: (username) => ipcRenderer.invoke('load-id-dictionary', username),

    // =================== BIOFORMATS FILE SCANNER APIS ===================

    // Recursively list microscopy files by extension
    listFilesRecursive: (dirPath, extensions) =>
        ipcRenderer.invoke('list-files-recursive', dirPath, extensions),

    // Auto-detect BioFormats CLI (showinf)
    detectBioFormats: (customPath) =>
        ipcRenderer.invoke('bioformats-detect', customPath),

    // Read OME-XML metadata from a microscopy file via showinf
    readOmeXml: (filePath, showiNFPath) =>
        ipcRenderer.invoke('bioformats-read-omexml', filePath, showiNFPath),

    // List files (non-recursive) in a directory – for metadata inheritance
    listDirFiles: (dirPath) =>
        ipcRenderer.invoke('list-dir-files', dirPath),

    // Load and parse a JSON file by absolute path – for metadata inheritance
    loadJsonPath: (filePath) =>
        ipcRenderer.invoke('load-json-path', filePath),

    // =================== OMERO PROXY APIS ===================

    // OMERO Python Proxy Server Management
    startOMEROProxy: (pythonPath = null) =>
        ipcRenderer.invoke('start-omero-proxy', pythonPath),

    stopOMEROProxy: () =>
        ipcRenderer.invoke('stop-omero-proxy'),

    getOMEROProxyStatus: () =>
        ipcRenderer.invoke('get-omero-proxy-status'),

    ensureOMEROProxyRunning: (settings = {}) =>
        ipcRenderer.invoke('start-omero-proxy', settings),

    testOMEROConnection: (serverUrl, username, password) =>
        ipcRenderer.invoke('test-omero-connection', serverUrl, username, password),

    // =================== DIRECT ZPL LABEL PRINTER APIS ===================

    listSystemPrinters: () =>
        ipcRenderer.invoke('printer-list-system'),

    testLabelPrinter: (config = {}) =>
        ipcRenderer.invoke('printer-test', config),

    printZplLabel: (payload = {}) =>
        ipcRenderer.invoke('printer-print-zpl', payload),

    // =================== WEBHOOK APIS ===================
    
    sendWebhook: (url, payload, headers, verifySsl) =>
        ipcRenderer.invoke('send-webhook', url, payload, headers, verifySsl),

    // =================== DIRECTORY CONFLICT RESOLUTION APIS ===================

    // Directory conflict resolution
    checkDirectoryExists: (directoryPath) =>
        ipcRenderer.invoke('check-directory-exists', directoryPath),

    generateAlternativeNames: (basePath, originalName) =>
        ipcRenderer.invoke('generate-alternative-names', basePath, originalName),

    showDirectoryConfirmationDialog: (options) =>
        ipcRenderer.invoke('show-directory-confirmation-dialog', options),

    // =================== LIFECYCLE EVENT LISTENERS (Phase 5.2) ===================

    // Listen for app-closing event from main process
    onAppClosing: (callback) => {
        ipcRenderer.on('app-closing', callback);
    },

    // Remove app-closing listener
    removeAppClosingListener: (callback) => {
        ipcRenderer.removeListener('app-closing', callback);
    },

    // =================== GENERIC APIS ===================

    // Generic invoke for future extensions
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args)
});

// Extended utilities for MetaFold v0.0.1
contextBridge.exposeInMainWorld('utils', {
    // =================== VERSION UTILITIES ===================

    // Get version info
    getVersionInfo: () => ({
        version: '0.0.1',
        name: 'MetaFold',
        description: 'Laboratory Data Management & Experiment Organization',
        author: 'Dr. Thomas Zobel',
        license: 'MIT',
        github: 'https://github.com/ThZobel/MetaFold',
        docs: 'https://metafold-docs.readthedocs.io/en/latest/',
        buildDate: new Date().toISOString(),
        platform: process.platform
    }),

    // =================== PATH UTILITIES ===================

    // Path utilities
    joinPath: (...paths) => ipcRenderer.invoke('joinPath', ...paths),

    // Get path separator for current platform
    getPathSeparator: () => {
        return process.platform === 'win32' ? '\\' : '/';
    },

    // Normalize path for current platform
    normalizePath: (path) => {
        if (process.platform === 'win32') {
            return path.replace(/\//g, '\\');
        } else {
            return path.replace(/\\/g, '/');
        }
    },

    // =================== PROJECT UTILITIES ===================

    // Project utilities
    formatProjectPath: (fullPath, basePath = '') => {
        if (basePath && fullPath.startsWith(basePath)) {
            return fullPath.substring(basePath.length + 1);
        }
        return fullPath;
    },

    looksLikeMetaFoldProject: (dirName) => {
        const patterns = [
            /^\d{4}-\d{2}-/, // Date prefix: 2024-06-
            /experiment/i,
            /study/i,
            /analysis/i,
            /project/i,
            /lab-/i,
            /-lab$/i
        ];
        return patterns.some(pattern => pattern.test(dirName));
    },

    parseProjectName: (projectPath) => {
        const dirName = projectPath.split(process.platform === 'win32' ? '\\' : '/').pop();
        return dirName
            .replace(/[-_]/g, ' ')
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replace(/\b\w/g, l => l.toUpperCase());
    },

    generateProjectId: () => {
        return 'proj_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    },

    // =================== TEMPLATE UTILITIES ===================

    // Template validation
    validateTemplateName: (name) => {
        if (!name || typeof name !== 'string') return false;
        if (name.trim().length === 0) return false;
        if (name.length > 100) return false;

        // Check for invalid characters
        const invalidChars = /[<>:"/\\|?*]/;
        if (invalidChars.test(name)) return false;

        return true;
    },

    // Clean template for storage
    cleanTemplateForStorage: (template) => {
        if (!template) return template;

        const clean = { ...template };

        // Remove UI-specific properties that shouldn't be stored
        delete clean._uiState;
        delete clean._dirty;
        delete clean._selected;
        delete clean._lastModified;
        delete clean._searchIndex;
        delete clean._cachedHtml;
        delete clean._renderCache;

        // Remove enhanced display properties (will be regenerated)
        delete clean.userDisplayName;
        delete clean.groupDisplayName;
        delete clean.userColor;
        delete clean.userInitials;
        delete clean.isOwn;
        delete clean.isShared;
        delete clean.originalIndex;

        // Ensure required fields exist
        return {
            ...clean,
            id: clean.id || `template_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            name: clean.name || 'Unnamed Template',
            type: clean.type || 'experiment',
            createdBy: clean.createdBy || 'Unknown',
            createdByGroup: clean.createdByGroup || 'Unknown',
            createdAt: clean.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
    },

    // Generate template filename
    generateTemplateFilename: (template) => {
        if (!template || !template.name) {
            const timestamp = new Date().toISOString().slice(0, 10);
            return `untitled_template_${timestamp}.json`;
        }

        // Safe filename from template name
        const safeName = template.name
            .replace(/[^a-zA-Z0-9\s-_]/g, '')
            .replace(/\s+/g, '_')
            .toLowerCase();

        return `${safeName}_template.json`;
    },

    // =================== FILE UTILITIES ===================

    // File extension utilities
    getFileExtension: (filename) => {
        return filename.split('.').pop().toLowerCase();
    },

    isFolder: (pathName) => {
        return pathName.endsWith('/') || pathName.endsWith('\\') || !pathName.includes('.');
    },

    // Template statistics
    getTemplateStats: (templates) => {
        return {
            total: templates.length,
            folders: templates.filter(t => t.type !== 'experiment').length,
            experiments: templates.filter(t => t.type === 'experiment').length
        };
    },

    // =================== SECURITY UTILITIES ===================

    // Check if data appears to be encrypted
    looksEncrypted: (data) => {
        if (typeof data === 'object' && data.encrypted && data.method) {
            return true;
        }

        // Check if string looks like base64 encrypted data
        if (typeof data === 'string' && data.length > 20) {
            const base64Regex = /^[A-Za-z0-9+/]+=*$/;
            return base64Regex.test(data);
        }

        return false;
    },

    // Mask sensitive data for logging
    maskSensitive: (text, maskChar = '*', visibleChars = 4) => {
        if (!text || typeof text !== 'string') return '';

        if (text.length <= visibleChars * 2) {
            return maskChar.repeat(text.length);
        }

        const start = text.substring(0, visibleChars);
        const end = text.substring(text.length - visibleChars);
        const middle = maskChar.repeat(Math.max(3, text.length - (visibleChars * 2)));

        return start + middle + end;
    },

    // Generate secure random ID
    generateSecureId: () => {
        const timestamp = Date.now().toString(36);
        const random = Math.random().toString(36).substring(2, 15);
        return `sec_${timestamp}_${random}`;
    },

    // =================== VALIDATION UTILITIES ===================

    // Validate password strength (simplified for v0.0.1)
    validatePasswordStrength: (password) => {
        if (!password) return { strength: 'none', score: 0, feedback: [] };

        const feedback = [];
        let score = 0;

        // Basic length check
        if (password.length >= 8) score += 2;
        else feedback.push('Use at least 8 characters');

        // Character variety
        if (/[a-z]/.test(password)) score += 1;
        if (/[A-Z]/.test(password)) score += 1;
        if (/[0-9]/.test(password)) score += 1;
        if (/[^A-Za-z0-9]/.test(password)) score += 1;

        // Determine strength
        let strength;
        if (score <= 1) strength = 'weak';
        else if (score <= 3) strength = 'medium';
        else strength = 'strong';

        return { strength, score, feedback };
    },

    // =================== LOGGING UTILITIES ===================

    // Simple logging for v0.0.1
    log: (level, message, data = null) => {
        const timestamp = new Date().toISOString();
        const logEntry = `[${timestamp}] [${level.toUpperCase()}] ${message}`;

        if (level === 'error') {
            console.error(logEntry, data);
        } else if (level === 'warn') {
            console.warn(logEntry, data);
        } else {
            console.log(logEntry, data);
        }
    },

    // =================== MENU UTILITIES ===================
    onMenuAction: (callback) => ipcRenderer.on('menu-action', (event, action) => callback(action))
});


// MetaFold v0.0.1 - First public release
console.log('🚀 MetaFold v0.0.1 preload.js loaded successfully');
console.log('📚 Documentation: https://metafold-docs.readthedocs.io/en/latest/');
console.log('🐙 GitHub: https://github.com/ThZobel/MetaFold');