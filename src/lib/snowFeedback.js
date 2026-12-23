import {Capacitor,registerPlugin} from '@capacitor/core';

const feedback=registerPlugin('BattleFeedback');
// One entry point for game haptics: native impact engine, web Vibration fallback.
export function buzz(duration=25,heavy=false){
 if(Capacitor.isNativePlatform())void feedback.impact({heavy}).catch(()=>{});
 else navigator.vibrate?.(duration);
}
