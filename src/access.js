'use strict';
const { db } = require('./db');

// Everything a teacher may see is derived from their (class, subject) assignments.
const teacherByUser = userId => db.prepare('SELECT * FROM teachers WHERE user_id = ?').get(userId);
const studentByUser = userId => db.prepare('SELECT * FROM students WHERE user_id = ?').get(userId);

function teacherClassIds(teacherId) {
  return db.prepare('SELECT DISTINCT class_id FROM teacher_assignments WHERE teacher_id = ?').all(teacherId).map(r => r.class_id);
}
function teacherCanAccessClass(teacherId, classId) {
  return !!db.prepare('SELECT 1 FROM teacher_assignments WHERE teacher_id = ? AND class_id = ?').get(teacherId, classId);
}
function teacherCanAccessClassSubject(teacherId, classId, subjectId) {
  return !!db.prepare('SELECT 1 FROM teacher_assignments WHERE teacher_id = ? AND class_id = ? AND subject_id = ?').get(teacherId, classId, subjectId);
}
function teacherCanSeeStudent(teacherId, studentId) {
  return !!db.prepare(`SELECT 1 FROM students s JOIN teacher_assignments ta ON ta.class_id = s.class_id
                       WHERE s.id = ? AND ta.teacher_id = ? LIMIT 1`).get(studentId, teacherId);
}

module.exports = { teacherByUser, studentByUser, teacherClassIds, teacherCanAccessClass, teacherCanAccessClassSubject, teacherCanSeeStudent };
