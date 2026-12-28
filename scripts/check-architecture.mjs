#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules, createRequire } from 'node:module'

// Orca's test loader rejects package imports; this Node-only checker uses the local dev dependency.
const ts = createRequire(import.meta.url)('typescript')

const BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]))
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const ROOT_FILES = ['main.ts', 'bin/flutter-toolkit.ts', 'src/panel.tsx', 'src/composition.ts']
const EXCLUDED = (file) => (
  file.endsWith('.d.ts') ||
  /\.(?:test|check|test-support)\.(?:ts|tsx)$/.test(file)
)

function sourceFiles(directory, includeExcluded = false) {
  if (!fs.existsSync(directory)) return []
  const result = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) result.push(...sourceFiles(fullPath, includeExcluded))
    else if (SOURCE_EXTENSIONS.includes(path.extname(entry.name)) && (includeExcluded || !EXCLUDED(fullPath))) result.push(fullPath)
  }
  return result
}

function uniqueFiles(files) {
  return [...new Set(files.filter((file) => fs.existsSync(file)).map((file) => path.resolve(file)))]
}

function productionFiles(root) {
  return uniqueFiles([
    ...ROOT_FILES.map((file) => path.join(root, file)),
    ...sourceFiles(path.join(root, 'src')),
  ].filter((file) => !EXCLUDED(file)))
}

function analysisFiles(root) {
  return uniqueFiles([
    ...ROOT_FILES.map((file) => path.join(root, file)),
    ...sourceFiles(path.join(root, 'src'), true),
  ])
}

function roleOf(file, root) {
  const relative = path.relative(root, file).split(path.sep).join('/')
  if (relative === 'main.ts') return 'worker-entrypoint'
  if (relative === 'bin/flutter-toolkit.ts') return 'cli'
  if (relative === 'src/panel.tsx') return 'panel-entrypoint'
  if (relative === 'src/composition.ts') return 'composition'
  if (relative === 'src/i18n.ts' || relative.startsWith('src/i18n/')) return 'panel-shared'
  if (relative === 'src/orca-ambient.ts') return 'shared-types'
  if (relative.startsWith('src/presentation/shared/')) return 'presentation-shared'
  if (relative.startsWith('src/presentation/panel/')) return 'panel'
  if (relative.startsWith('src/presentation/worker/')) return 'worker-presentation'
  if (relative.startsWith('src/contracts/')) return 'contracts'
  if (relative.startsWith('src/domain/')) return 'domain'
  if (relative.startsWith('src/application/')) return 'application'
  if (relative.startsWith('src/adapters/')) return 'adapters'
  if (relative.startsWith('src/')) return 'worker'
  return 'unknown'
}

function compilerOptionsFor(root) {
  const configPath = ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.json')
  if (!configPath) return {
    allowJs: true,
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  }
  const config = ts.readConfigFile(configPath, ts.sys.readFile)
  if (config.error) return {
    allowJs: true,
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  }
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath))
  return { ...parsed.options, allowJs: true, allowImportingTsExtensions: true }
}

function resolveImport(fromFile, specifier, compilerOptions) {
  if (!specifier.startsWith('.')) return null
  const resolved = ts.resolveModuleName(specifier, fromFile, compilerOptions, ts.sys).resolvedModule?.resolvedFileName
  if (resolved && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return path.resolve(resolved)

  // Keep the checker useful for small fixtures and configs whose resolver does not
  // expose an extensionless candidate, while retaining TypeScript's precedence.
  const base = path.resolve(path.dirname(fromFile), specifier)
  const candidates = []
  const extension = path.extname(base)
  if (extension) {
    candidates.push(base)
    if (['.js', '.jsx', '.mjs', '.cjs'].includes(extension)) {
      for (const sourceExtension of SOURCE_EXTENSIONS.slice(0, 4)) candidates.push(base.slice(0, -extension.length) + sourceExtension)
    }
  } else {
    for (const sourceExtension of SOURCE_EXTENSIONS) candidates.push(`${base}${sourceExtension}`)
  }
  for (const candidate of candidates) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return path.resolve(candidate)
  for (const sourceExtension of SOURCE_EXTENSIONS) {
    const candidate = path.join(base, `index${sourceExtension}`)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return path.resolve(candidate)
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
      if (!moduleSpecifier || !ts.isStringLiteral(moduleSpecifier)) continue
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause
        const namedBindings = clause?.namedBindings
        const allNamedImportsAreTypes = namedBindings && ts.isNamedImports(namedBindings) &&
          namedBindings.elements.length > 0 && namedBindings.elements.every((element) => element.isTypeOnly)
        add(statement, moduleSpecifier.text, clause?.isTypeOnly || allNamedImportsAreTypes ? 'import-type' : 'import')
      } else {
        const exportClause = statement.exportClause
        const allNamedExportsAreTypes = exportClause && ts.isNamedExports(exportClause) &&
          exportClause.elements.length > 0 && exportClause.elements.every((element) => element.isTypeOnly)
        add(statement, moduleSpecifier.text, statement.isTypeOnly || allNamedExportsAreTypes ? 'import-type' : 'export')
      }
    }
  }
  function visit(node) {
    if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) add(node, node.argument.literal.text, 'import-type')
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0]
      if (argument && ts.isStringLiteral(argument)) add(node, argument.text, 'dynamic-import')
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      const argument = node.arguments[0]
      if (argument && ts.isStringLiteral(argument)) add(node, argument.text, 'require')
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

function report(errors, sourceFile, node, message) {
  errors.push(`${location(node, sourceFile)} ${message}`)
}

function isInfrastructureSpecifier(specifier) {
  return BUILTINS.has(specifier) || specifier.startsWith('node:') || specifier === 'orca' || specifier.startsWith('orca/')
}

function isNodeInfrastructure(specifier) {
  return BUILTINS.has(specifier) || specifier.startsWith('node:')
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

const ROLE_POLICIES = Object.freeze({
  contracts: { allowed: ['contracts'], external: false, infrastructure: false },
  domain: { allowed: ['domain'], external: false, infrastructure: false },
  application: { allowed: ['domain', 'application', 'contracts'], external: false, infrastructure: false },
  adapters: { allowed: ['domain', 'adapters', 'contracts', 'application', 'shared-types'], external: true, infrastructure: true, applicationTypesOnly: true },
  'presentation-shared': { allowed: ['contracts', 'presentation-shared'], external: false, infrastructure: false },
  'panel-shared': { allowed: ['panel-shared', 'contracts'], external: false, infrastructure: false },
  panel: { allowed: ['panel', 'panel-entrypoint', 'presentation-shared', 'panel-shared', 'contracts', 'domain'], external: true, infrastructure: false, externalModules: new Set(['orca']) },
  'panel-entrypoint': { allowed: ['panel', 'panel-entrypoint', 'presentation-shared', 'panel-shared', 'contracts', 'domain'], external: true, infrastructure: false, externalModules: new Set(['orca']) },
  'worker-presentation': { allowed: ['worker-presentation', 'presentation-shared', 'contracts', 'shared-types'], external: true, infrastructure: false, externalModules: new Set(['orca']) },
  composition: { allowed: ['composition', 'worker', 'domain', 'application', 'adapters', 'contracts', 'shared-types'], external: true, infrastructure: true },
  'worker-entrypoint': { allowed: ['worker-entrypoint', 'composition', 'worker', 'domain', 'application', 'adapters', 'contracts', 'presentation-shared', 'worker-presentation', 'shared-types'], external: false, infrastructure: true },
  cli: { allowed: ['cli', 'domain', 'application', 'adapters', 'contracts', 'shared-types'], external: true, infrastructure: true },
  worker: { allowed: ['worker', 'domain', 'application', 'adapters', 'contracts', 'presentation-shared', 'worker-presentation', 'shared-types'], external: true, infrastructure: true },
})

function panelRole(role) {
  return role === 'panel' || role === 'panel-entrypoint'
}

function workerRole(role) {
  return ['worker', 'worker-presentation', 'worker-entrypoint', 'composition', 'cli'].includes(role)
}

function boundaryViolation(from, to, specifier, kind, target, root) {
  const policy = ROLE_POLICIES[from]
  if (!policy) return null
  if (!specifier.startsWith('.')) {
    if (!policy.external || (policy.externalModules && !policy.externalModules.has(specifier))) {
      return `external import ${specifier} is not allowed in ${from}`
    }
    return null
  }
  if (!target) return null
  if (to === 'unknown') return 'internal production dependency has unknown architecture role'
  if (!policy.allowed.includes(to)) {
    if (panelRole(from)) return `panel may not import ${to}${to === 'adapters' ? ' directly' : ''}`
    if (from === 'worker-presentation') return `worker presentation may not import ${to}`
    if (from === 'presentation-shared') return 'presentation/shared may depend only on contracts or presentation/shared'
    return `${from} may not import ${to}`
  }
  if (from === 'adapters' && to === 'application') {
    if (kind !== 'import-type') return 'adapters may import application only as types through ports or interfaces'
    const targetPath = path.relative(root, target).split(path.sep).join('/')
    if (!targetPath.endsWith('/ports.ts') && !targetPath.endsWith('/editor.ts')) return 'adapters may import only typed application ports or interfaces'
  }
  return null
}

function checkInfrastructureGlobals(sourceFile, role, errors) {
  if (!['domain', 'application', 'presentation-shared', 'panel', 'panel-entrypoint'].includes(role)) return
  function visit(node) {
    if (ts.isIdentifier(node) && ['process', 'Buffer', 'WebSocket', 'require', '__dirname', '__filename'].includes(node.text)) report(errors, sourceFile, node, `infrastructure global ${node.text} is not allowed in ${role}`)
    if (ts.isQualifiedName(node) && node.left.getText(sourceFile) === 'NodeJS') report(errors, sourceFile, node, `NodeJS type is not allowed in ${role}`)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function checkDependency(source, target, entry, sourceFile, root, errors, standaloneProduction) {
  if (target?.endsWith('.d.ts')) return
  const from = roleOf(source, root)
  const to = target ? roleOf(target, root) : null
  const specifier = entry.specifier
  if (standaloneProduction && target && EXCLUDED(target) && !target.endsWith('.d.ts')) {
    report(errors, sourceFile, entry.node, 'production code may not import test, check, or support files')
  }
  const violation = boundaryViolation(from, to, specifier, entry.kind, target, root)
  if (violation) report(errors, sourceFile, entry.node, violation)
  const policy = ROLE_POLICIES[from]
  if (policy && !policy.infrastructure && isInfrastructureSpecifier(specifier) && !policy.externalModules?.has(specifier)) {
    const message = panelRole(from) && isNodeInfrastructure(specifier)
      ? `Node.js import ${specifier} is not allowed in panel UI`
      : `infrastructure import ${specifier} is not allowed in ${from}`
    report(errors, sourceFile, entry.node, message)
  }
}

export function checkArchitecture(root = process.cwd()) {
  const files = productionFiles(root)
  const standaloneProduction = new Set(files)
  const errors = []
  const compilerOptions = compilerOptionsFor(root)
  const sourceByPath = new Map()
  const graph = new Map()
  const runtimeGraph = new Map()
  let allFiles = analysisFiles(root)

  // Include every statically reachable internal module, even when it lives
  // outside the conventional source directories. Excluded files are harmless
  // when standalone, but are part of the graph once production reaches them.
  let program
  let changed = true
  while (changed) {
    changed = false
    program = ts.createProgram(allFiles, { ...compilerOptions, noResolve: true })
    for (const file of allFiles) {
      const sourceFile = program.getSourceFile(file)
      if (!sourceFile) continue
      sourceByPath.set(file, sourceFile)
      for (const entry of moduleSpecifiers(sourceFile)) {
        const resolved = resolveImport(file, entry.specifier, compilerOptions)
        if (!resolved || resolved.endsWith('.d.ts') || allFiles.includes(resolved)) continue
        allFiles.push(resolved)
        changed = true
      }
    }
  }
  const fileSet = new Set(allFiles)

  for (const file of allFiles) {
    const sourceFile = sourceByPath.get(file) ?? program.getSourceFile(file)
    if (!sourceFile) continue
    sourceByPath.set(file, sourceFile)
    const edges = []
    const runtimeEdges = []
    for (const entry of moduleSpecifiers(sourceFile)) {
      const resolved = resolveImport(file, entry.specifier, compilerOptions)
      const isInternal = entry.specifier.startsWith('.')
      if (standaloneProduction.has(file) && isInternal && !resolved) report(errors, sourceFile, entry.node, `unresolved internal dependency ${entry.specifier}`)
      const resolvedPath = resolved && path.resolve(resolved)
      if (resolvedPath && fileSet.has(resolvedPath) && !resolvedPath.endsWith('.d.ts')) {
        edges.push(resolvedPath)
        if (entry.kind !== 'import-type') runtimeEdges.push(resolvedPath)
      }
      if (standaloneProduction.has(file)) checkDependency(file, resolved, entry, sourceFile, root, errors, true)
    }
    graph.set(file, edges)
    runtimeGraph.set(file, runtimeEdges)
    if (standaloneProduction.has(file)) {
      const role = roleOf(file, root)
      if (role === 'contracts') checkSerializableContracts(sourceFile, errors)
      checkInfrastructureGlobals(sourceFile, role, errors)
    }
  }

  // Check every runtime path reachable from independent production files,
  // including re-exports, dynamic imports and excluded intermediaries.
  for (const file of files) {
    const from = roleOf(file, root)
    const origin = sourceByPath.get(file)
    const seen = new Set([file])
    const queue = [...(runtimeGraph.get(file) ?? [])]
    while (queue.length) {
      const target = queue.shift()
      if (seen.has(target)) continue
      seen.add(target)
      const to = roleOf(target, root)
      const through = path.relative(root, target).split(path.sep).join('/')
      const policy = ROLE_POLICIES[from]
      if (policy && !policy.allowed.includes(to)) {
        const prefix = panelRole(from) || from === 'worker-presentation' || workerRole(from)
          ? 'dependency chain reaches forbidden'
          : 'dependency chain reaches'
        report(errors, origin, origin, `${prefix} ${to} through ${through}`)
      }
      queue.push(...(runtimeGraph.get(target) ?? []))
    }
  }

  const visiting = new Set()
  const visited = new Set()
  function visitCycle(file, trail = []) {
    if (visiting.has(file)) {
      errors.push(`${[...trail, file].map((item) => path.relative(root, item).split(path.sep).join('/')).join(' -> ')} cyclic dependency`)
      return
    }
    if (visited.has(file)) return
    visiting.add(file)
    for (const target of runtimeGraph.get(file) ?? []) visitCycle(target, [...trail, file])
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
  } else console.log('Architecture boundary check passed.')
}
