import {Capacitor,registerPlugin} from '@capacitor/core';
import {useEffect,useRef} from 'react';

const feedback=registerPlugin('BattleFeedback');
export function buzz(duration=25,heavy=false){
 if(Capacitor.isNativePlatform())void feedback.impact({heavy}).catch(()=>{});
 else navigator.vibrate?.(duration);
}

// One impact per damage event. Repairs and repeated snapshots stay silent.
export function useShieldBreak(remaining){
 const previous=useRef(remaining);
 useEffect(()=>{
  if(remaining<previous.current)buzz(remaining===0?55:35,remaining===0);
  previous.current=remaining;
 },[remaining]);
}
