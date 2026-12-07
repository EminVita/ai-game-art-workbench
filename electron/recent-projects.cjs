const {DatabaseSync} = require('node:sqlite');
const path = require('node:path');

function withHistory(userData, action) {
  const db = new DatabaseSync(path.join(userData,'recent-projects.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS recent (seq INTEGER PRIMARY KEY, key TEXT UNIQUE, root TEXT NOT NULL, name TEXT NOT NULL)');
    return action(db);
  } finally { db.close(); }
}
function remember(userData,{root,name}) {
  const key = path.resolve(root).toLowerCase();
  withHistory(userData, db => {
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT OR REPLACE INTO recent(key,root,name) VALUES (?,?,?)').run(key,root,name);
    db.exec('DELETE FROM recent WHERE seq NOT IN (SELECT seq FROM recent ORDER BY seq DESC LIMIT 10); COMMIT');
  });
}
function list(userData) {
  return withHistory(userData, db => db.prepare('SELECT root,name FROM recent ORDER BY seq DESC').all());
}
module.exports={remember,list};
