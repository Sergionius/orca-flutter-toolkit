import { discoverFlutterProjects, discoverProjectNames } from './adapters/node/project-discovery.ts'

/** Compatibility facade for existing consumers; discovery lives in the node adapter. */
export const flutterProjects = discoverFlutterProjects
export const flutterProjectNames = discoverProjectNames
