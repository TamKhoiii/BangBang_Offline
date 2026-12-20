/* Native action identities from SystemSetModel, separate from DOM event codes.
 * Unknown/unsupported actions retain their bindings but do not acquire invented
 * gameplay behavior. Duplicate imported mappings are disabled, never double-fire.
 *
 * Control modes (stored in localStorage under `bb_control_mode`):
 * - 'classic' (default): Traditional Bang Bang WASD / Arrow movement + E/Space/R/Q skills.
 * - 'moba' (LMHT option):
 *   Q (81) / Left click (1000) -> slot 0 (basic attack aimed at cursor)
 *   W (87) -> slot 1 (action 69, skill 1)
 *   E (69) -> slot 10 (action 82, skill 2 / passive)
 *   R (82) -> slot 2 (action 32, skill 3 / ultimate)
 *   D (68) / F (70) -> slot 4 / 13 (action 81, commander / summoner spell)
 *   Right click (1001) -> move with A* shortest-path pathfinding
 *   S (83) -> stop movement
 */
const ACTIONS=[82,69,32,81,1000,1001,71,70,90,88,67,66,72];
const ALLOWED=new Set([...'BCEFGHIJKLMNOPQRTUVXYZ'.split('').map(k=>k.charCodeAt(0)),
 ...Array.from({length:10},(_,i)=>48+i),32,1000,1001,...Array.from({length:10},(_,i)=>96+i)]);
export const INPUT_ACTION_SLOTS=Object.freeze({82:10,69:1,32:2,81:4,1000:0});
// M8.5's user-selected first-use default. An explicit empty native array means
// the player chose ordinary casting and must never be replaced by this default.
export const DEFAULT_QUICKCAST_SLOTS=Object.freeze([10,1,2,4]);
export const CONTROL_MODE_STORAGE_KEY='bb_control_mode';

export function controlModePreference() {
 try {
  return globalThis.localStorage?.getItem(CONTROL_MODE_STORAGE_KEY)==='moba'?'moba':'classic';
 } catch {
  return 'classic';
 }
}

export function saveControlModePreference(mode) {
 const normalized=mode==='moba'?'moba':'classic';
 try { globalThis.localStorage?.setItem(CONTROL_MODE_STORAGE_KEY,normalized); } catch { /* Storage unavailable. */ }
 return normalized;
}

export function isMobaMode() {
 return controlModePreference()==='moba';
}

export function quickcastSlots(options) {
 return Array.isArray(options?.skillSlot)?options.skillSlot.filter(Number.isInteger):[...DEFAULT_QUICKCAST_SLOTS];
}

export function nativeEventKey(event) {
 if(event.type?.startsWith('pointer')||event.type?.startsWith('mouse'))return event.button===0?1000:event.button===2?1001:null;
 const code=event.code||'';
 if(/^Key[A-Z]$/.test(code))return code.charCodeAt(3);
 if(/^Digit[0-9]$/.test(code))return Number(code.slice(5))+48;
 if(/^Numpad[0-9]$/.test(code))return Number(code.slice(6))+96;
 if(code==='Space'||event.key===' ')return 32;
 if(!code&&/^[A-Za-z0-9]$/.test(event.key||''))return event.key.toUpperCase().charCodeAt(0);
 return null;
}

export function nativeInputOptions(settings,{moba=isMobaMode()}={}) {
 if(moba) {
  const mapping=Object.fromEntries(ACTIONS.map(action=>[action,action]));
  // Basic attack: Q (81) & Left click (1000) -> slot 0.
  // Weakest -> strongest 3-skill layout + D/F summoner spell:
  // action 69 (slot 1) -> W (87), action 82 (slot 10) -> E (69),
  // action 32 (slot 2, Ult) -> R (82), action 81 (slot 4/13, Commander) -> D (68) & F (70).
  mapping[69]=87;
  mapping[82]=69;
  mapping[32]=82;
  mapping[81]=68;
  mapping[1000]=1000;
  mapping[1001]=null; // Right click is reserved for LoL-style pathfinding movement.
  const byKey=new Map([
   [81,1000], // Q -> slot 0 (basic attack aimed at cursor)
   [87,69],   // W -> slot 1 (skill 1)
   [69,82],   // E -> slot 10 (skill 2)
   [82,32],   // R -> slot 2 (skill 3 / ultimate)
   [68,81],   // D -> slot 4/13 (summoner / commander spell)
   [70,81],   // F -> slot 4/13 (summoner / commander spell alias)
   [1000,1000], // Left click -> basic attack aimed at cursor
  ]);
  const quickcast=new Set(quickcastSlots(settings?.options));
  return {moba:true,mapping,byKey,quickcast,signature:JSON.stringify(['moba',mapping,[...quickcast]])};
 }
 const mapping=Object.fromEntries(ACTIONS.map(action=>[action,action]));
 for(const pair of settings?.options?.keyBoardSet||[]) {
  const m=/^(\d+)-(\d+)$/.exec(pair);if(!m)continue;
  const action=Number(m[1]),key=Number(m[2]);
  if(Object.hasOwn(mapping,action))mapping[action]=ALLOWED.has(key)?key:null;
 }
 const counts=new Map();for(const key of Object.values(mapping))if(key!==null)counts.set(key,(counts.get(key)||0)+1);
 const byKey=new Map();for(const [action,key] of Object.entries(mapping))if(key!==null&&counts.get(key)===1)byKey.set(key,Number(action));
 const quickcast=new Set(quickcastSlots(settings?.options));
 return {moba:false,mapping,byKey,quickcast,signature:JSON.stringify(['classic',mapping,[...quickcast]])};
}
