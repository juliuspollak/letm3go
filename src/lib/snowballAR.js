// Bridge to the SnowballAR plugin (ios/App/App/SnowballAR.swift). The camera,
// ARKit/SceneKit scene, crosshair aim, Vision people tracking and the
// peer-to-peer link live natively; this file only forwards calls and frames.
// Every decision about throws, snow and scoring stays in snowballReal.js.
import {Capacitor,registerPlugin} from '@capacitor/core';
const native=registerPlugin('SnowballAR');
export const snowballARAvailable=()=>Capacitor.getPlatform()==='ios'&&Capacitor.isPluginAvailable('SnowballAR');

// Events: `frame` (view-projection matrix, camera, the aim point under the
// crosshair, people in view, shared people, participants, shared snow patches,
// tracking state), `peers` (connected room phones), `hit` (another phone snowed
// the player holding this one: `{userId, name, kind, hitId}`), `status` (camera
// permission, local network, error).
export const snowballAR={
 available:snowballARAvailable,
 identityKey:()=>native.identityKey(),
 start:options=>snowballARAvailable()?native.start(options):Promise.reject(new Error('Real snowball needs the iPhone app.')),
 stop:()=>snowballARAvailable()?native.stop():Promise.resolve(),
 // Names, player links, anchor aliases, snow patches on people and balls to render.
 sync:state=>snowballARAvailable()?native.sync(state):Promise.resolve(),
 // A throw landed on a physical surface: pin the snow there (world anchor on the
 // phone, shared with the other phone in the room).
 addSplat:splat=>snowballARAvailable()&&typeof native.addSplat==='function'?Promise.resolve(native.addSplat(splat)).catch(()=>{}):Promise.resolve(),
 // Tell a linked player's phone that this phone snowed them. The native link
 // retries until that phone acknowledges the alert and drops a repeated hitId,
 // so one accepted hit alerts (and vibrates) exactly once.
 notifyHit:hit=>snowballARAvailable()&&typeof native.notifyHit==='function'?Promise.resolve(native.notifyHit(hit)).catch(()=>{}):Promise.resolve(),
 openSettings:()=>snowballARAvailable()?native.openSettings():Promise.resolve(),
 addListener:(event,callback)=>snowballARAvailable()?native.addListener(event,callback):Promise.resolve({remove:()=>{}}),
};
