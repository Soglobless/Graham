'use strict';
const session = require('express-session');
const { db } = require('./db');

// Small SQLite-backed session store so logins survive restarts.
class SqliteStore extends session.Store {
  constructor() {
    super();
    this.get_ = db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?');
    this.set_ = db.prepare('INSERT INTO sessions(sid,sess,expires) VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess, expires=excluded.expires');
    this.del_ = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.touch_ = db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?');
    this.sweep_ = db.prepare('DELETE FROM sessions WHERE expires <= ?');
    setInterval(() => { try { this.sweep_.run(Date.now()); } catch (e) { /* ignore */ } }, 15 * 60 * 1000).unref();
  }
  expiry(sess) {
    const e = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 3600 * 1000;
    return e;
  }
  get(sid, cb) {
    try { const r = this.get_.get(sid, Date.now()); cb(null, r ? JSON.parse(r.sess) : null); } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try { this.set_.run(sid, JSON.stringify(sess), this.expiry(sess)); cb && cb(null); } catch (e) { cb && cb(e); }
  }
  destroy(sid, cb) {
    try { this.del_.run(sid); cb && cb(null); } catch (e) { cb && cb(e); }
  }
  touch(sid, sess, cb) {
    try { this.touch_.run(this.expiry(sess), sid); cb && cb(null); } catch (e) { cb && cb(e); }
  }
}
module.exports = SqliteStore;
