'use strict';
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { UPLOAD_DIR } = require('./db');

const MB = 1024 * 1024;

// Files are kept in memory, checked, then written under a random name.
function parser(maxBytes) {
  return multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: 1, fields: 40 } });
}

// Express middleware: parse one file; on a problem set req.uploadError instead of crashing.
function single(field, maxBytes = 4 * MB) {
  const m = parser(maxBytes).single(field);
  return (req, res, next) => m(req, res, err => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE'
        ? `That file is too large (max ${Math.round(maxBytes / MB)}MB).`
        : 'The file could not be uploaded.';
    }
    next();
  });
}

function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
function sniffDocument(buf) {
  const img = sniffImage(buf);
  if (img) return img;
  if (buf.slice(0, 5).toString() === '%PDF-') return 'pdf';
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 3 && buf[3] === 4) {
    const ext = path.extname(buf._name || '').toLowerCase();
    return ['.docx', '.pptx', '.xlsx'].includes(ext) ? ext.slice(1) : 'zip-office';
  }
  return null;
}

function write(sub, buf, ext) {
  const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, sub, name), buf, { mode: 0o640 });
  return name;
}

// Returns stored filename, or null if no file was sent. Throws Error with a user-friendly message.
function saveImage(file, sub, { allowed = ['jpg', 'png', 'webp'] } = {}) {
  if (!file) return null;
  const kind = sniffImage(file.buffer);
  if (!kind || !allowed.includes(kind)) throw new Error(`Please upload a ${allowed.map(a => a.toUpperCase()).join(', ')} image.`);
  return write(sub, file.buffer, kind);
}
// Teaching materials: images, PDF and Word/PowerPoint/Excel files.
function saveDocument(file, sub) {
  if (!file) return null;
  file.buffer._name = file.originalname;
  const kind = sniffDocument(file.buffer);
  if (!kind || kind === 'zip-office') throw new Error('Allowed files: PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx) or an image.');
  return write(sub, file.buffer, kind);
}
function remove(sub, name) {
  if (!name || /[\\/]/.test(name)) return;
  try { fs.unlinkSync(path.join(UPLOAD_DIR, sub, name)); } catch (e) { /* already gone */ }
}
function filePath(sub, name) {
  if (!name || /[\\/]/.test(name) || !/^[a-f0-9]{32}\.[a-z0-9]+$/.test(name)) return null;
  const p = path.join(UPLOAD_DIR, sub, name);
  return fs.existsSync(p) ? p : null;
}

module.exports = { single, saveImage, saveDocument, remove, filePath, MB };
