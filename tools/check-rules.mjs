// Static rules gate for the browser's code: what the project's requirements rule out, checked without running
// anything. Prints `path:line  rule-id  message` for each violation, then `Rules: N files checked.` (N counts the
// .ts and .html files). Exits 1 on any violation.
//
//   node tools/check-rules.mjs                           the folders in ROOTS
//   node tools/check-rules.mjs projects/oriel-ui/src     these folders instead
//
// TypeScript is parsed with the TypeScript compiler API. Templates (.html files and inline `template:` strings)
// are scanned as text, comments left out. The rules, by id:
//
//   no-constructor        a class with a constructor: field initialisers and inject() do that work
//   no-class              a class under electron/, contract/, extensions/ or bridge/: they hold functions and
//                         plain data. `new` of another's class (Electron's, a Worker, the bridge's McpServer)
//                         makes no class of one's own and passes. One file is let off: Electron's hook for a
//                         language model takes a subclass of its own class
//   no-legacy-decorator   @Input, @Output, @ViewChild, @ViewChildren, @ContentChild, @ContentChildren,
//                         @HostBinding, @HostListener
//   no-standalone         `standalone:` in @Component, @Directive or @Pipe metadata (it is the default)
//   no-change-detection   `changeDetection:` in that metadata (OnPush is the default)
//   no-provided-in-root   projects/browser: @Injectable({ providedIn: 'root' }), where @Service() belongs
//   no-legacy-import      projects/browser: CommonModule, NgClass, NgStyle, NgIf, NgFor, NgForOf, NgSwitch,
//                         FormsModule, ReactiveFormsModule
//   no-legacy-template    *ngIf, *ngFor, *ngSwitch, ngClass, ngStyle, ngModel in a template
//   no-any                the `any` type
//   no-zone               zone.js: an import of it, provideZoneChangeDetection, NgZone, a mention in
//                         package.json or angular.json, an installed node_modules/zone.js
//   contract-imports      contract/ imports from Electron, Angular or Node
//   no-zone-in-build      a file in dist/browser/ holds zone.js (checked when the folder exists)
//   no-mock-in-build      a file in dist/browser/ holds the mock bridge, __orielMock (likewise)
//
// Ambient declarations (`declare class …`, .d.ts files) describe code that lives elsewhere, so no-class and
// no-constructor leave them alone.
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import ts from 'typescript';

/**
 * The folders the gate covers. The design system's library keeps the same rules, so it is in; so are the
 * built-in extensions' sources and the bridge, the program beside the browser that an agent starts.
 */
const ROOTS = [
  'projects/browser/src',
  'contract',
  'electron',
  'e2e',
  'projects/oriel-ui/src',
  'extensions',
  'bridge',
];
/** The folders that hold functions and plain data alone (no-class). */
const FUNCTIONS_ONLY = ['contract/', 'electron/', 'extensions/', 'bridge/'];
const BUILD = 'dist/browser';
/**
 * The one file under electron/ that holds a class: Electron's API there is a class to extend. It is held to
 * no-constructor like every other.
 */
const ONE_CLASS = 'electron/ai-host/page-model.ts';

const LEGACY_DECORATORS = {
  Input: 'input()',
  Output: 'output()',
  ViewChild: 'viewChild()',
  ViewChildren: 'viewChildren()',
  ContentChild: 'contentChild()',
  ContentChildren: 'contentChildren()',
  HostBinding: "the decorator's host object",
  HostListener: "the decorator's host object",
};
const LEGACY_IMPORTS = [
  'CommonModule',
  'NgClass',
  'NgStyle',
  'NgIf',
  'NgFor',
  'NgForOf',
  'NgSwitch',
  'FormsModule',
  'ReactiveFormsModule',
];
const ZONE_NAMES = ['provideZoneChangeDetection', 'NgZone'];
const ZONE_MODULE = /^zone\.js(\/|$)/;
/** The marker tools/bundle.mjs looks for. */
const ZONE_IN_BUILD = /__zone_symbol__|Zone\.__symbol__/;
const MOCK_IN_BUILD = /__orielMock/;
/** What a template may not hold: [pattern, what to use]. A name counts only when it stands alone. */
const LEGACY_TEMPLATE = [
  [/\*ng(?:If|For|Switch\w*)(?![\w-])/g, '@if, @for and @switch'],
  [/(?<![\w.*-])ng(?:If|ForOf|For|Switch\w*)(?![\w-])/g, '@if, @for and @switch'],
  [/(?<![\w.*-])ng(?:Class|Style)(?![\w-])/g, 'class and style bindings'],
  [/(?<![\w.*-])ngModel\w*(?![\w-])/g, 'Signal Forms'],
];

const violations = [];
/** Records a violation. The same thing twice on one line is one violation. */
function add(file, line, rule, message) {
  const same = (v) =>
    v.file === file && v.line === line && v.rule === rule && v.message === message;
  if (!violations.some(same)) {
    violations.push({ file, line, rule, message });
  }
}

/** Every file under a folder, as paths from the workspace root, in a stable order. */
function filesUnder(folder) {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        return entry.name === 'node_modules' ? [] : filesUnder(file);
      }
      return [file];
    });
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/** The name a decorator is applied by: `Input` for `@Input()`, `@Input` and `@core.Input()`. */
function decoratorName(decorator) {
  const applied = decorator.expression;
  const name = ts.isCallExpression(applied) ? applied.expression : applied;
  if (ts.isPropertyAccessExpression(name)) {
    return name.name.text;
  }
  return ts.isIdentifier(name) ? name.text : '';
}

/** The properties of the object a decorator is called with: `@Component({ … })`. */
function metadataOf(decorator) {
  const applied = decorator.expression;
  const first = ts.isCallExpression(applied) ? applied.arguments[0] : undefined;
  return first && ts.isObjectLiteralExpression(first) ? first.properties : [];
}

function propertyName(property) {
  const name = property.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : '';
}

/** The module a node imports from, as its string literal: import, export … from, import(), require(), import type. */
function importedModule(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)
      ? node.moduleSpecifier
      : null;
  }
  if (ts.isImportEqualsDeclaration(node)) {
    const from = node.moduleReference;
    return ts.isExternalModuleReference(from) && ts.isStringLiteralLike(from.expression)
      ? from.expression
      : null;
  }
  if (ts.isImportTypeNode(node)) {
    return ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)
      ? node.argument.literal
      : null;
  }
  if (ts.isCallExpression(node)) {
    const called = node.expression;
    const loads =
      called.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(called) && called.text === 'require');
    const first = node.arguments[0];
    return loads && first && ts.isStringLiteralLike(first) ? first : null;
  }
  return null;
}

/** Whether the contract may not import a module: Electron, Angular, or anything of Node's. */
function outsideContract(module) {
  return (
    /^electron(\/|$)/.test(module) ||
    module.startsWith('@angular/') ||
    module.startsWith('node:') ||
    builtinModules.includes(module)
  );
}

function checkTemplate(file, text, lineOf) {
  // A comment keeps its length and its line breaks, so that what follows keeps its place.
  const markup = text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
  for (const [pattern, instead] of LEGACY_TEMPLATE) {
    for (const found of markup.matchAll(pattern)) {
      add(file, lineOf(found.index), 'no-legacy-template', `${found[0]}: use ${instead}.`);
    }
  }
}

function checkTypeScript(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line + 1;
  const report = (node, rule, message) => add(file, lineOf(node.getStart(source)), rule, message);
  const ambient = (node) => source.isDeclarationFile || (node.flags & ts.NodeFlags.Ambient) !== 0;
  const inBrowser = file.startsWith('projects/browser/');
  const inContract = file.startsWith('contract/');
  const functionsOnly =
    FUNCTIONS_ONLY.some((folder) => file.startsWith(folder)) && file !== ONE_CLASS;

  function checkDecorator(decorator) {
    const name = decoratorName(decorator);
    if (name in LEGACY_DECORATORS) {
      report(decorator, 'no-legacy-decorator', `@${name}: use ${LEGACY_DECORATORS[name]}.`);
    }
    for (const property of metadataOf(decorator)) {
      const key = propertyName(property);
      if (['Component', 'Directive', 'Pipe'].includes(name)) {
        if (key === 'standalone') {
          report(property, 'no-standalone', `standalone in @${name}: it is the default.`);
        }
        if (key === 'changeDetection') {
          report(
            property,
            'no-change-detection',
            `changeDetection in @${name}: OnPush is the default.`,
          );
        }
      }
      if (name === 'Component' && key === 'template' && ts.isPropertyAssignment(property)) {
        const start = property.initializer.getStart(source);
        checkTemplate(file, source.text.slice(start, property.initializer.end), (index) =>
          lineOf(start + index),
        );
      }
      if (
        inBrowser &&
        name === 'Injectable' &&
        key === 'providedIn' &&
        ts.isPropertyAssignment(property) &&
        ts.isStringLiteralLike(property.initializer) &&
        property.initializer.text === 'root'
      ) {
        report(
          decorator,
          'no-provided-in-root',
          "@Injectable({ providedIn: 'root' }): use @Service().",
        );
      }
    }
  }

  function checkImport(node, module) {
    if (ZONE_MODULE.test(module.text)) {
      report(module, 'no-zone', `An import of ${module.text}: the app is zoneless.`);
    }
    if (inContract && outsideContract(module.text)) {
      report(
        module,
        'contract-imports',
        `The contract imports ${module.text}: it may not depend on Electron, Angular or Node.`,
      );
    }
    const names = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : undefined;
    if (inBrowser && names && ts.isNamedImports(names)) {
      for (const element of names.elements) {
        const imported = (element.propertyName ?? element.name).text;
        if (LEGACY_IMPORTS.includes(imported)) {
          report(
            element,
            'no-legacy-import',
            `${imported}: use built-in control flow, class and style bindings, and Signal Forms.`,
          );
        }
      }
    }
  }

  function visit(node) {
    if (ts.isConstructorDeclaration(node) && !ambient(node)) {
      report(node, 'no-constructor', 'A constructor: use field initialisers and inject() instead.');
    }
    if (ts.isClassLike(node) && functionsOnly && !ambient(node)) {
      report(
        node,
        'no-class',
        'A class: electron/, contract/, extensions/ and bridge/ hold functions and plain data.',
      );
    }
    if (ts.isDecorator(node)) {
      checkDecorator(node);
    }
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      report(node, 'no-any', 'The any type: name the real type, or use unknown.');
    }
    if (ts.isIdentifier(node) && ZONE_NAMES.includes(node.text)) {
      report(node, 'no-zone', `${node.text}: the app is zoneless.`);
    }
    const module = importedModule(node);
    if (module) {
      checkImport(node, module);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

/** zone.js may not be asked for, configured or installed. */
function checkZoneInWorkspace() {
  for (const file of ['package.json', 'angular.json']) {
    if (fs.existsSync(file)) {
      for (const [index, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
        if (/zone\.js/.test(line)) {
          add(file, index + 1, 'no-zone', 'zone.js is named here: the app is zoneless.');
        }
      }
    }
  }
  if (fs.existsSync('node_modules/zone.js')) {
    add('node_modules/zone.js', 1, 'no-zone', 'zone.js is installed: nothing may depend on it.');
  }
}

/** The built app may hold neither zone.js nor the mock bridge. */
function checkBuild() {
  if (!fs.existsSync(BUILD)) {
    return;
  }
  for (const file of filesUnder(BUILD)) {
    const text = fs.readFileSync(file, 'latin1');
    const zone = ZONE_IN_BUILD.exec(text);
    if (zone) {
      add(file, lineAt(text, zone.index), 'no-zone-in-build', 'zone.js is in the built app.');
    }
    const mock = MOCK_IN_BUILD.exec(text);
    if (mock) {
      add(
        file,
        lineAt(text, mock.index),
        'no-mock-in-build',
        'The mock bridge (__orielMock) is in the built app: build without the mock configuration.',
      );
    }
  }
}

const asked = process.argv.slice(2).map((folder) => folder.replace(/\/+$/, ''));
const roots = asked.length ? asked : ROOTS;
const missing = roots.filter((folder) => !fs.existsSync(folder));
if (missing.length) {
  console.error(
    `No such folder: ${missing.join(', ')}. Run this from the workspace root: node tools/check-rules.mjs`,
  );
  process.exit(1);
}

let checked = 0;
for (const file of roots.flatMap(filesUnder)) {
  if (/\.[cm]?ts$/.test(file)) {
    checkTypeScript(file);
    checked++;
  } else if (file.endsWith('.html')) {
    const text = fs.readFileSync(file, 'utf8');
    checkTemplate(file, text, (index) => lineAt(text, index));
    checked++;
  }
}
checkZoneInWorkspace();
checkBuild();

violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
for (const { file, line, rule, message } of violations) {
  console.log(`${file}:${line}  ${rule}  ${message}`);
}
console.log(`Rules: ${checked} files checked.`);
process.exit(violations.length ? 1 : 0);
