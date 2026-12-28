// Run from the repository root with Node and Visual Studio 2022.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bim-diagnostics-'));
const read = file => fs.readFileSync(file, 'utf8');
const options = { shell: false, windowsHide: true, stdio: 'inherit' };
const csc = process.env.CSC || 'C:/Program Files/Microsoft Visual Studio/2022/Community/MSBuild/Current/Bin/Roslyn/csc.exe';
const base = read('BIMaestro/app et excel/Supabase/BaseTrackedCommand.cs');
const weight = read('BIMaestro/commands/AnalysePoids/CommandAnalysePoids.cs');
const extract = (source, start, end) => {
    const i = source.indexOf(start), j = source.indexOf(end, i);
    if (i < 0 || j < 0) throw new Error(start);
    return source.slice(i, j);
};
const source = path.join(tmp, 'Command.cs');
const exe = path.join(tmp, 'Checks.exe');
fs.writeFileSync(source, [
    'using System.IO; using Licensing; using BIMaestro.Localization;',
    extract(base, 'using Autodesk.Revit.DB;', '    internal static class OperationTelemetry'),
    base.slice(base.indexOf('    public abstract class BaseTrackedCommand')),
    'partial class Weight : BaseTrackedCommand {',
    extract(weight, 'protected override Result OnExecute', '/// <summary>'),
    extract(weight, 'internal static string LocalFolder', 'private List<SearchRoot> GetSearchRoots'),
    '}'
].join('\n'));
execFileSync(csc, ['/nologo', '/out:' + exe, source, path.join(__dirname, 'Checks.cs'),
    'BIMaestro/commands/Dossier famille/FamilyBrowserCommand.cs'], options);
execFileSync(exe, [], options);
for (const file of [source, exe]) fs.unlinkSync(file);
fs.rmdirSync(tmp);
