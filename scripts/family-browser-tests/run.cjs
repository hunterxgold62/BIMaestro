// Exécuter depuis le dépôt avec node scripts/family-browser-tests/run.cjs
// Tests hors Revit, avec Roslyn de Visual Studio 2022 et le kit de ciblage .NET 4.8.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '../../BIMaestro/commands/Dossier famille');
// WPF resolves local StaticResource names only when the view is created.
// Check this tab against its own keys and the shared theme even without Revit.
const windowXaml = fs.readFileSync(path.join(project, 'FamilyBrowserPlugin.xaml'), 'utf8');
const theme = fs.readFileSync(path.resolve(project, '../../Themes/BIMaestroTheme.xaml'), 'utf8');
const settings = windowXaml.match(/<TabItem x:Name="SettingsTabItem"[\s\S]*?<\/TabItem>/)?.[0];
if (!settings) throw new Error('Onglet Paramètres introuvable.');
const keys = new Set(Array.from((settings + theme).matchAll(/x:Key="([^"]+)"/g), m => m[1]));
for (const [, name] of settings.matchAll(/\{StaticResource ([^}]+)\}/g))
    if (!keys.has(name)) throw new Error('Ressource WPF absente des paramètres : ' + name);
console.log('OK - ressources WPF des paramètres');

const frameworks = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)',
    'Reference Assemblies/Microsoft/Framework/.NETFramework/v4.8');
const csc = process.env.CSC_EXE || ['Community', 'Professional', 'Enterprise', 'BuildTools']
    .map(edition => path.join(process.env.ProgramFiles || 'C:/Program Files',
        'Microsoft Visual Studio/2022', edition, 'MSBuild/Current/Bin/Roslyn/csc.exe'))
    .find(file => fs.existsSync(file));
if (!csc || !fs.existsSync(frameworks))
    throw new Error('Installer les outils de compilation VS 2022 et le kit .NET 4.8. CSC_EXE permet de choisir csc.exe.');

function run(file, args) {
    const result = spawnSync(file, args, { stdio: 'inherit', shell: false, windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(path.basename(file) + ' a échoué (' + result.status + ').');
}

const output = path.resolve(__dirname, '../../tmp');
fs.mkdirSync(output, { recursive: true });
const temp = fs.realpathSync(output);
if (path.dirname(temp) !== fs.realpathSync(path.resolve(__dirname, '../..')))
    throw new Error('Dossier temporaire extérieur au dépôt.');
const folder = fs.mkdtempSync(path.join(temp, 'bimaestro-family-tests-'));
try {
    const exe = path.join(folder, 'FamilyBrowserTests.exe');
    const references = ['mscorlib', 'System', 'System.Core', 'System.Drawing', 'System.Xml', 'WindowsBase', 'PresentationCore'];
    const sources = ['FamilyLibraryFiles.cs', 'FamilyLibraryDiagnostics.cs', 'FamilyTypeCatalog.cs', 'ImageResolver.cs',
        'image native de revit/ThumbnailCache.cs', 'Photo auto/PreviewBackground.cs', 'Photo auto/PreviewResampler.cs', 'Photo auto/PreviewFraming.cs',
        'Photo auto/PreviewImageProcessor.cs', 'Photo auto/PreviewRefresh.cs', 'Photo auto/AutoPreviewQueue.cs',
        'Photo auto/PreviewScheduling.cs', 'Photo auto/AutoPreviewSession.cs', 'Photo auto/PreviewWorkerClient.cs'];
    const tests = ['Program.cs', 'DiagnosticTests.cs', 'PreviewRefreshTests.cs', 'AutoPreviewQueueTests.cs', 'SchedulingTests.cs'];
    run(csc, ['/nologo', '/noconfig', '/nostdlib+', '/langversion:latest', '/target:exe', '/out:' + exe,
        ...references.map(name => '/reference:' + path.join(frameworks, name + '.dll')),
        ...sources.map(name => path.join(project, name)), ...tests.map(name => path.join(__dirname, name))]);
    run(exe, []);
    run(process.execPath, [path.join(__dirname, 'comparison.test.cjs')]);

    if (process.argv.length > 2) {
        if (process.argv.length !== 4 || process.argv[2] !== '--plugin-dir')
            throw new Error('Argument facultatif attendu : --plugin-dir <dossier compilé pour Revit 2023 ou 2024>');
        const plugin = path.resolve(process.argv[3]);
        for (const assembly of ['BIMaestro.dll', 'Newtonsoft.Json.dll'])
            fs.copyFileSync(path.join(plugin, assembly), path.join(folder, assembly));
        const integration = path.join(folder, 'IndexTests.exe');
        run(csc, ['/nologo', '/noconfig', '/nostdlib+', '/langversion:latest', '/target:exe', '/out:' + integration,
            ...references.map(name => '/reference:' + path.join(frameworks, name + '.dll')),
            '/reference:' + path.join(folder, 'BIMaestro.dll'), path.join(__dirname, 'IndexTests.cs'),
            path.join(__dirname, 'TypePreferenceTests.cs')]);
        run(integration, [path.resolve(__dirname, '../../Demo/NavigateurFamilles')]);

        const revit = process.env.BIMAESTRO_TEST_REVIT_DIR || path.join(process.env.ProgramFiles || 'C:/Program Files',
            'Autodesk', plugin.includes('2024') ? 'Revit 2024' : 'Revit 2023');
        if (fs.existsSync(path.join(revit, 'RevitAPIUI.dll'))) {
            const menus = path.join(folder, 'MenuTests.exe');
            run(csc, ['/nologo', '/noconfig', '/nostdlib+', '/langversion:latest', '/target:exe', '/out:' + menus,
                ...[...references, 'System.Xaml', 'PresentationFramework', 'System.Windows.Forms']
                    .map(name => '/reference:' + path.join(frameworks, name + '.dll')),
                ...['RevitAPI', 'RevitAPIUI'].map(name => '/reference:' + path.join(revit, name + '.dll')),
                '/reference:' + path.join(folder, 'BIMaestro.dll'), path.join(__dirname, 'MenuTests.cs')]);
            run(menus, [revit]);
        } else console.log('Menus WPF ignorés, préciser BIMAESTRO_TEST_REVIT_DIR pour les DLL Revit.');
    }
} finally {
    const actual = fs.realpathSync(folder);
    if (path.dirname(actual) === temp && actual === folder && path.basename(actual).startsWith('bimaestro-family-tests-'))
        fs.rmSync(actual, { recursive: true, force: true, maxRetries: 3 });
}
