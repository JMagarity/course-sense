// Tests run without a server to fetch course files from, so every course is registered up front, as if the
// player had opened each one before. Tests of loading itself call resetLoadedCourses().
import type { Course } from '../engine/types'
import { registerCourse } from '../course/course'

const files = import.meta.glob<Course>(['../course/*.json', '!../course/courses.index.json'], { eager: true, import: 'default' })
for (const c of Object.values(files)) registerCourse(c)
