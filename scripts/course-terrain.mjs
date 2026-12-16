// Adds real terrain to an imported course: downloads USGS 3DEP 1 m elevation and writes one height grid
// per hole into <slug>.terrain.bin next to the course JSON, plus terrainHeader / terrainFile / terrainSource.
// Unless --no-trees: also downloads the 3DEP lidar point clouds over the course, builds a 1 m canopy height
// grid, writes it per hole into the bin (canopy), and replaces the OSM `trees` areas inside the course
// boundary with tree stands traced from the canopy (holes the lidar does not cover keep their OSM trees).
//
//   node scripts/course-terrain.mjs src/course/commonwealth.json [--no-trees]
//
// The course JSON written by the importer is the input. Re-running gives byte-identical output (lidar trees
// lie inside the course, so a re-run removes and redraws them). To get the OSM trees back, re-run the
// importer. Responses are cached in .cache/terrain/<slug>/, lidar tiles in .cache/lidar/. Needs network
// the first time (about 1 GB of lidar for Commonwealth).

import { addTerrain } from './lib/add-terrain.mjs'

const args = process.argv.slice(2).filter(a => !a.startsWith('--'))
const withTrees = !process.argv.includes('--no-trees')
const coursePath = args[0]
if (!coursePath) { console.error('usage: node scripts/course-terrain.mjs <course.json> [--no-trees]'); process.exit(1) }
addTerrain(coursePath, { withTrees }).catch(e => { console.error(e); process.exit(1) })
