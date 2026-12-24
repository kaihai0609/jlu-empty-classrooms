import {access} from 'node:fs/promises';
for(const path of ['public/index.html','public/app.js','functions/api.mjs','netlify/database/migrations/20261224074500_school_sessions.sql'])await access(path);
console.log('Public mobile app and database migration are ready.');
