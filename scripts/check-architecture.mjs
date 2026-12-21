#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules, createRequire } from 'node:module'

// Orca's test loader rejects package imports; this Node-only checker uses the local dev dependency.
const ts = createRequire(import.meta.url)('typescript')

const BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]))
const LAYERS = new Set(['contracts', 'domain', 'application', 'adapters', 'presentation'])
const LEGACY_MODULES = new Set([
  'session', 'build', 'tests', 'launch', 'launch-plan', 'run', 'projects', 'sdk',
  'sdk-info', 'avd', 'device-tools', 'device-logs', 'log-stream', 'machine',
  'pub', 'arb', 'signing', 'format', 'dtd', 'vm', 'widgets', 'agent',
  'refresh-bridge', 'config-form',
])

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

function sourceFiles(directory) {
  if (!fs.existsSync(directory)) return []
  const result = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) result.push(...sourceFiles(fullPath))
    else if (SOURCE_EXTENSIONS.includes(path.extname(entry.name)) && !entry.name.endsWith('.d.ts')) result.push(fullPath)
  }
  return result
}

function layerOf(file, srcRoot) {
  const relative = path.relative(srcRoot, file)
  const [layer] = relative.split(path.sep)
  return LAYERS.has(layer) ? layer : null
}

function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null
  const base = path.resolve(path.dirname(fromFile), specifier)
  const candidates = []
  if (path.extname(base)) candidates.push(base)
  else for (const extension of SOURCE_EXTENSIONS) candidates.push(`${base}${extension}`)
  for (const candidate of candidates) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  for (const extension of SOURCE_EXTENSIONS) {
    const candidate = path.join(base, `index${extension}`)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  return null
}

function moduleSpecifiers(sourceFile) {
  const result = []
  const add = (node, specifier, kind) => {
    if (typeof specifier === 'string') result.push({ node, specifier, kind })
  }
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
      const moduleSpecifier = statement.moduleSpecifier
      if (moduleSpecifier && ts.isStringLiteral(moduleSpecifier)) add(statement, moduleSpecifier.text, ts.isImportDeclaration(statement) ? 'import' : 'export')
    }
  }
  function visit(node) {
    if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) add(node, node.argument.literal.text, 'import-type')
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0]
      if (argument && ts.isStringLiteral(argument)) add(node, argument.text, 'dynamic-import')
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return result
}

function location(node, sourceFile) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  return `${sourceFile.fileName}:${position.line + 1}:${position.character + 1}`
}

function isInfrastructureSpecifier(specifier) {
  return BUILTINS.has(specifier) || specifier.startsWith('node:') || specifier === 'orca' || specifier.startsWith('orca/')
}

function report(errors, sourceFile, node, message) {
  errors.push(`${location(node, sourceFile)} ${message}`)
}

function checkSerializableContracts(sourceFile, errors) {
  const forbiddenNames = new Set(['Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'RegExp', 'URL', 'Buffer', 'WebSocket', 'NodeJS'])
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) continue
    if (ts.isEmptyStatement(statement)) continue
    report(errors, sourceFile, statement, 'contracts may contain only type/interface declarations and contract imports')
  }
  function visit(node) {
    if (ts.isMethodSignature(node) || ts.isCallSignatureDeclaration(node) || ts.isConstructSignatureDeclaration(node) || ts.isFunctionTypeNode(node) || ts.isConstructorTypeNode(node)) {
      report(errors, sourceFile, node, 'contracts may not declare executable or callback-shaped members')
    }
    if (ts.isTypeReferenceNode(node)) {
      const name = node.typeName.getText(sourceFile)
      if (forbiddenNames.has(name) || name.startsWith('NodeJS.')) report(errors, sourceFile, node, `contracts use non-serializable or environment-specific type ${name}`)
    }
    if (ts.isTypeQueryNode(node) || ts.isImportTypeNode(node)) report(errors, sourceFile, node, 'contracts may not query runtime or imported values')
    ts.forEachChild(node, visit)
  }
  for (const statement of sourceFile.statements) ts.forEachChild(statement, visit)
}

export function checkArchitecture(root = process.cwd()) {
  const srcRoot = path.join(root, 'src')
  const files = sourceFiles(srcRoot).filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx') && !file.endsWith('.check.ts'))
  const checkedFiles = files.filter((file) => layerOf(file, srcRoot))
  const fileSet = new Set(files.map((file) => path.resolve(file)))
  const errors = []
  const graph = new Map()
  const sourceByPath = new Map()
  const program = ts.createProgram(files, { allowJs: true, noResolve: true, noLib: true })

  for (const file of files) {
    const sourceFile = program.getSourceFile(file)
    if (!sourceFile) continue
    const normalized = path.resolve(file)
    sourceByPath.set(normalized, sourceFile)
    const imports = moduleSpecifiers(sourceFile)
    const edges = []
    for (const entry of imports) {
      const { specifier } = entry
      const resolved = resolveImport(file, specifier)
      if (resolved && fileSet.has(path.resolve(resolved))) edges.push(path.resolve(resolved))
      const layer = layerOf(file, srcRoot)
      const targetLayer = resolved ? layerOf(resolved, srcRoot) : null
      if (layer === 'contracts' && (!specifier.startsWith('.') || !resolved || layerOf(resolved, srcRoot) !== 'contracts')) {
        report(errors, sourceFile, entry.node, 'contracts may depend only on contracts')
      }
      if ((layer === 'domain' || layer === 'application') && isInfrastructureSpecifier(specifier)) {
        report(errors, sourceFile, entry.node, `infrastructure import ${specifier} is not allowed in ${layer}`)
      }
      if (layer === 'presentation' && targetLayer === 'adapters') {
        report(errors, sourceFile, entry.node, 'presentation may not import adapters directly; compose dependencies at the root')
      }
      if (layer === 'presentation' && targetLayer === null && resolved && path.extname(resolved) === '.tsx') {
        report(errors, sourceFile, entry.node, 'worker presentation may not import panel TSX')
      }
      if (layer === 'presentation' && file.includes(`${path.sep}presentation${path.sep}panel${path.sep}`) && resolved && targetLayer === null) {
        const targetRelative = path.relative(srcRoot, resolved)
        if (targetRelative !== 'i18n.ts') report(errors, sourceFile, entry.node, 'panel presentation may not import worker modules')
      }
      if ((layer === 'domain' || layer === 'application') && !specifier.startsWith('.') && specifier !== 'typescript') {
        report(errors, sourceFile, entry.node, `external import ${specifier} is not allowed in ${layer}`)
      }
      if ((layer === 'domain' || layer === 'application') && specifier.startsWith('.') && resolved) {
        const targetRelative = path.relative(srcRoot, resolved)
        const targetTop = targetRelative.split(path.sep)[0]
        if (targetTop && !LAYERS.has(targetTop)) report(errors, sourceFile, entry.node, `legacy module ${targetRelative} is not allowed in ${layer}`)
        if (layer === 'domain' && (targetLayer === 'application' || targetLayer === 'contracts' || targetLayer === 'adapters' || targetLayer === 'presentation')) {
          report(errors, sourceFile, entry.node, `domain may not import ${targetLayer}`)
        }
        if (layer === 'application' && (targetLayer === 'adapters' || targetLayer === 'presentation')) {
          report(errors, sourceFile, entry.node, `application may not import ${targetLayer}`)
        }
      }
    }
    graph.set(normalized, edges)
    if (layerOf(file, srcRoot) === 'contracts') checkSerializableContracts(sourceFile, errors)
    const layer = layerOf(file, srcRoot)
    if (layer === 'domain' || layer === 'application') {
      function visit(node) {
        if (ts.isIdentifier(node) && ['process', 'Buffer', 'WebSocket'].includes(node.text)) report(errors, sourceFile, node, `infrastructure global ${node.text} is not allowed in ${layer}`)
        if (ts.isQualifiedName(node) && node.left.getText(sourceFile) === 'NodeJS') report(errors, sourceFile, node, `NodeJS type is not allowed in ${layer}`)
        ts.forEachChild(node, visit)
      }
      visit(sourceFile)
    }
  }

  // Catch re-export and legacy-module bypasses transitively, not only on direct imports.
  for (const file of checkedFiles) {
    const layer = layerOf(file, srcRoot)
    if (layer !== 'domain' && layer !== 'application') continue
    const seen = new Set([file])
    const queue = [...(graph.get(file) ?? [])]
    while (queue.length) {
      const target = queue.shift()
      if (seen.has(target)) continue
      seen.add(target)
      const targetLayer = layerOf(target, srcRoot)
      if (layer === 'domain' && ['application', 'contracts', 'adapters', 'presentation'].includes(targetLayer)) {
        report(errors, sourceByPath.get(file), sourceByPath.get(file), `dependency chain reaches ${targetLayer}`)
      }
      if (layer === 'application' && ['adapters', 'presentation'].includes(targetLayer)) {
        report(errors, sourceByPath.get(file), sourceByPath.get(file), `dependency chain reaches ${targetLayer}`)
      }
      const relative = path.relative(srcRoot, target)
      if (relative.split(path.sep).length === 1 && LEGACY_MODULES.has(path.basename(target, path.extname(target)))) {
        report(errors, sourceByPath.get(file), sourceByPath.get(file), `dependency chain reaches legacy module ${relative}`)
      }
      queue.push(...(graph.get(target) ?? []))
    }
  }
  // Production dependency graphs must be acyclic, including composition and presentation.
  const visiting = new Set()
  const visited = new Set()
  function visitCycle(file, trail = []) {
    if (visiting.has(file)) {
      const cycle = [...trail, file].map((item) => path.relative(srcRoot, item)).join(' -> ')
      errors.push(`${cycle} cyclic dependency`)
      return
    }
    if (visited.has(file)) return
    visiting.add(file)
    for (const target of graph.get(file) ?? []) visitCycle(target, [...trail, file])
    visiting.delete(file)
    visited.add(file)
  }
  for (const file of files) visitCycle(file)
  return [...new Set(errors)].sort()
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const errors = checkArchitecture(process.cwd())
  if (errors.length) {
    console.error(`Architecture boundary check failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`)
    for (const error of errors) console.error(`- ${error}`)
    process.exitCode = 1
  } else {
    console.log('Architecture boundary check passed.')
  }
}
