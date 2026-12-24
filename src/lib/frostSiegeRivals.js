// Family rivalry for Frost Siege. The server tallies every verified knockout
// between two players (frost_sync returns it with the profile); the game only
// reads and orders it. `wins` are the knockouts I scored on that player,
// `losses` the knockouts they scored on me.
export function sanitizeRivals(raw){
 const rows=[];
 for(const entry of Array.isArray(raw)?raw:[]){
  if(!entry||typeof entry!=='object')continue;
  const userId=typeof entry.userId==='string'?entry.userId.slice(0,64):'';
  if(!userId||rows.some(row=>row.userId===userId))continue;
  const name=typeof entry.name==='string'&&entry.name.trim()?entry.name.trim().slice(0,60):'Player';
  const wins=Math.max(0,Math.min(1e9,Math.floor(Number(entry.wins)||0)));
  const losses=Math.max(0,Math.min(1e9,Math.floor(Number(entry.losses)||0)));
  if(!wins&&!losses)continue;
  rows.push({userId,name,wins,losses});
 }
 return rows.slice(0,25);
}

// The compact statistics view: how many players I have defeated, everyone I
// have traded knockouts with (most contested first) and my biggest rival — the
// player with the most knockouts between us, then the most knockouts I scored.
export function rivalrySummary(raw){
 const rows=sanitizeRivals(raw).map(row=>({...row,total:row.wins+row.losses}))
  .sort((left,right)=>right.total-left.total||right.wins-left.wins
   ||left.name.localeCompare(right.name)||(left.userId<right.userId?-1:1));
 return {defeated:rows.filter(row=>row.wins>0).length,rival:rows[0]||null,rows};
}
