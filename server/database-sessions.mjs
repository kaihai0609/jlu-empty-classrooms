import {seal,unseal} from '../lib/session-store.mjs';

export function databaseSessionStore(database, secret, id) {
  const query = (sql, values) => database.sql.unsafe(sql, values);
  return {
    async load() {
      const [row] = await query('SELECT payload,version,expires_at FROM school_sessions WHERE user_id = $1',[id]);
      if(!row || Number(row.expires_at)<=Date.now())return null;
      return {value:await unseal(row.payload,secret,id),version:row.version,expiresAt:Number(row.expires_at)};
    },
    async save(value,expiresAt,expected) {
      const payload=await seal(value,secret,id);const version=crypto.randomUUID();
      const result=expected===undefined
        ? await query('INSERT INTO school_sessions (user_id,payload,version,expires_at) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET payload=EXCLUDED.payload,version=EXCLUDED.version,expires_at=EXCLUDED.expires_at WHERE school_sessions.expires_at <= $5 RETURNING user_id',[id,payload,version,expiresAt,Date.now()])
        : await query('UPDATE school_sessions SET payload=$1,version=$2,expires_at=$3 WHERE user_id=$4 AND version=$5 RETURNING user_id',[payload,version,expiresAt,id,expected]);
      return result.length===1;
    },
    async claim(expected) {
      if(Number(/^lease:(\d+):/.exec(expected)?.[1])>Date.now())return null;
      const lease=`lease:${Date.now()+90000}:${crypto.randomUUID()}`;
      const result=await query('UPDATE school_sessions SET version=$1 WHERE user_id=$2 AND version=$3 RETURNING user_id',[lease,id,expected]);
      return result.length===1 ? lease : null;
    },
    async checkpoint(value,expiresAt,lease) {
      const payload=await seal(value,secret,id);
      const result=await query('UPDATE school_sessions SET payload=$1,expires_at=$2 WHERE user_id=$3 AND version=$4 RETURNING user_id',[payload,expiresAt,id,lease]);
      return result.length===1;
    },
    async remove(expected) {
      if(expected===undefined)await query('DELETE FROM school_sessions WHERE user_id=$1',[id]);
      else await query('DELETE FROM school_sessions WHERE user_id=$1 AND version=$2',[id,expected]);
    },
  };
}
